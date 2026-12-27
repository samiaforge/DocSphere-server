import { ObjectId, type Db, type Document } from "mongodb";
import {
  APPOINTMENT_COLLECTION,
  getAppointmentCollection,
} from "../appointments/appointment.model.ts";
import {
  computedAppointmentStatusExpression,
  toDhakaMinuteKey,
} from "../appointments/appointment.status.ts";
import {
  DOCTOR_COLLECTION,
  getDoctorProfileCollection,
} from "../doctor/doctor.model.ts";
import {
  getPaymentCollection,
  PAYMENT_COLLECTION,
} from "../payments/payment.model.ts";
import { getDoctorRatingSummary } from "../reviews/review.service.ts";
import type {
  AdminAnalytics,
  AdminAnalyticsSummary,
  AdminMonthlyTrend,
  AdminSpecialtyMetric,
  AdminStatusMetric,
  MonthlyAppointmentVolumePoint,
  MonthlyRevenuePoint,
  OperatorAnalytics,
  OperatorAnalyticsSummary,
} from "./analytics.interface.ts";

/** Better Auth owns the `user` collection; the admin analytics only reads it. */
const BETTER_AUTH_USER_COLLECTION = "user" as const;

export type AnalyticsServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class AnalyticsServiceError extends Error {
  statusCode: number;
  code: AnalyticsServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: AnalyticsServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "AnalyticsServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Shape produced by the summary aggregation `$project` stage. */
interface OperatorSummaryAggregationResult {
  totalAppointments: number;
  completedConsultations: number;
  consultationProgress: {
    pending: number;
    inProgress: number;
    completed: number;
    cancelled: number;
  };
  totalRevenueBDT: number;
}

/** Shape produced by the monthly volume aggregation `$project` stage. */
type MonthlyVolumeAggregationResult = MonthlyAppointmentVolumePoint;

/** Shape produced by the 12-month revenue aggregation `$project` stage. */
interface MonthlyRevenueAggregationResult {
  months: MonthlyRevenuePoint[];
}

const EMPTY_CONSULTATION_PROGRESS = {
  pending: 0,
  inProgress: 0,
  completed: 0,
  cancelled: 0,
} as const;

const toObjectId = (
  value: string | ObjectId,
  fieldName: string,
): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    return new ObjectId(value);
  }
  throw new AnalyticsServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

/**
 * Resolves the doctor profile owned by the authenticated operator. Analytics
 * are always scoped to this profile id, never to a client-supplied id.
 */
const resolveOperatorDoctor = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<{ _id: ObjectId }> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");

  const doctor = await getDoctorProfileCollection(db).findOne(
    { userId },
    {
      projection: {
        _id: 1,
        applicationStatus: 1,
        accountStatus: 1,
      },
    },
  );

  if (!doctor) {
    throw new AnalyticsServiceError(
      404,
      "NOT_FOUND",
      "Doctor profile not found.",
    );
  }

  if (
    doctor.applicationStatus !== "approved" ||
    doctor.accountStatus !== "active"
  ) {
    throw new AnalyticsServiceError(
      403,
      "FORBIDDEN",
      "Only approved, active doctor accounts can view analytics.",
    );
  }

  return { _id: doctor._id };
};

/**
 * Summary pipeline over the operator's appointments.
 *
 * `$match`  - restricts every later stage to the authenticated doctor.
 * `$lookup` - joins successfully paid payments for each appointment.
 * `$group`  - counts each status and sums paid revenue in one pass.
 * `$project` - shapes the typed summary response.
 */
const buildSummaryPipeline = (
  doctorId: ObjectId,
  nowMinuteKey: string,
): Document[] => [
  {
    $match: {
      doctorId,
    },
  },
  {
    $set: {
      effectiveStatus: computedAppointmentStatusExpression(nowMinuteKey),
    },
  },
  {
    $lookup: {
      from: PAYMENT_COLLECTION,
      let: { appointmentId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$bookingId", "$$appointmentId"] },
            status: "paid",
          },
        },
        {
          $group: {
            _id: null,
            revenueMinor: { $sum: { $toDouble: "$amount.amountMinor" } },
          },
        },
      ],
      as: "paidPayments",
    },
  },
  {
    $group: {
      _id: null,
      totalAppointments: { $sum: 1 },
      pending: {
        $sum: { $cond: [{ $eq: ["$effectiveStatus", "pending"] }, 1, 0] },
      },
      inProgress: {
        $sum: { $cond: [{ $eq: ["$effectiveStatus", "in-progress"] }, 1, 0] },
      },
      completed: {
        $sum: { $cond: [{ $eq: ["$effectiveStatus", "completed"] }, 1, 0] },
      },
      cancelled: {
        $sum: { $cond: [{ $eq: ["$effectiveStatus", "cancelled"] }, 1, 0] },
      },
      totalRevenueMinor: {
        $sum: { $ifNull: [{ $first: "$paidPayments.revenueMinor" }, 0] },
      },
    },
  },
  {
    $project: {
      _id: 0,
      totalAppointments: 1,
      completedConsultations: "$completed",
      consultationProgress: {
        pending: "$pending",
        inProgress: "$inProgress",
        completed: "$completed",
        cancelled: "$cancelled",
      },
      totalRevenueBDT: {
        $round: [{ $divide: ["$totalRevenueMinor", 100] }, 2],
      },
    },
  },
];

/**
 * Monthly appointment volume pipeline.
 *
 * `$match`   - restricts to the authenticated doctor.
 * `$group`   - buckets appointments by the `YYYY-MM` prefix of the real
 *              appointment `date` string and counts them.
 * `$project` - renames the bucket key to `month`.
 */
const buildMonthlyVolumePipeline = (doctorId: ObjectId): Document[] => [
  {
    $match: {
      doctorId,
    },
  },
  {
    $group: {
      _id: { $substrCP: ["$date", 0, 7] },
      appointments: { $sum: 1 },
    },
  },
  {
    $project: {
      _id: 0,
      month: "$_id",
      appointments: 1,
    },
  },
  {
    $sort: { month: 1 },
  },
];

/**
 * Monthly revenue for the last 12 months from successfully paid payments.
 *
 * `$match`   - keeps only `paid` payments, then only payments whose booking is
 *              one of the authenticated doctor's appointments.
 * `$group`   - sums paid amounts (minor units) per calendar month.
 * `$project` - expands the grouped rows into exactly 12 zero-filled months.
 *
 * `$facet` guarantees one output document even when the doctor has no paid
 * payments, so the 12-month window is always complete.
 */
const buildMonthlyRevenuePipeline = (doctorId: ObjectId): Document[] => [
  {
    $match: {
      status: "paid",
    },
  },
  {
    $lookup: {
      from: APPOINTMENT_COLLECTION,
      let: { bookingId: "$bookingId" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$_id", "$$bookingId"] },
            doctorId,
          },
        },
        { $project: { _id: 1 } },
      ],
      as: "appointment",
    },
  },
  {
    $match: {
      "appointment.0": { $exists: true },
    },
  },
  {
    $group: {
      _id: {
        $dateToString: {
          format: "%Y-%m",
          date: { $ifNull: ["$receivedAt", "$timestamp"] },
        },
      },
      revenueMinor: { $sum: { $toDouble: "$amount.amountMinor" } },
    },
  },
  {
    $facet: {
      monthRows: [
        { $project: { _id: 0, month: "$_id", revenueMinor: 1 } },
      ],
    },
  },
  {
    $project: {
      _id: 0,
      months: {
        $map: {
          input: { $range: [0, 12] },
          as: "offset",
          in: {
            $let: {
              vars: {
                month: {
                  $dateToString: {
                    format: "%Y-%m",
                    date: {
                      $dateSubtract: {
                        startDate: "$$NOW",
                        unit: "month",
                        amount: { $subtract: [11, "$$offset"] },
                      },
                    },
                  },
                },
              },
              in: {
                $let: {
                  vars: {
                    matched: {
                      $ifNull: [
                        {
                          $first: {
                            $filter: {
                              input: "$monthRows",
                              as: "entry",
                              cond: { $eq: ["$$entry.month", "$$month"] },
                            },
                          },
                        },
                        { revenueMinor: 0 },
                      ],
                    },
                  },
                  in: {
                    month: "$$month",
                    revenueBDT: {
                      $round: [
                        { $divide: ["$$matched.revenueMinor", 100] },
                        2,
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
];

/**
 * Builds the operator analytics dashboard. All figures are calculated by
 * MongoDB aggregation pipelines; no appointment or payment records are loaded
 * into Node.js and reduced there.
 */
export const getOperatorAnalytics = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<OperatorAnalytics> => {
  const doctor = await resolveOperatorDoctor(db, authenticatedUserId);
  const nowMinuteKey = toDhakaMinuteKey();

  const [summaryRows, monthlyVolume, monthlyRevenueRows, ratingSummary] =
    await Promise.all([
      getAppointmentCollection(db)
        .aggregate<OperatorSummaryAggregationResult>(
          buildSummaryPipeline(doctor._id, nowMinuteKey),
        )
        .toArray(),
      getAppointmentCollection(db)
        .aggregate<MonthlyVolumeAggregationResult>(
          buildMonthlyVolumePipeline(doctor._id),
        )
        .toArray(),
      getPaymentCollection(db)
        .aggregate<MonthlyRevenueAggregationResult>(
          buildMonthlyRevenuePipeline(doctor._id),
        )
        .toArray(),
      getDoctorRatingSummary(db, doctor._id),
    ]);

  const summaryRow = summaryRows[0];

  const summary: OperatorAnalyticsSummary = {
    doctorId: doctor._id.toHexString(),
    totalRevenueBDT: summaryRow?.totalRevenueBDT ?? 0,
    totalAppointments: summaryRow?.totalAppointments ?? 0,
    completedConsultations: summaryRow?.completedConsultations ?? 0,
    consultationProgress:
      summaryRow?.consultationProgress ?? { ...EMPTY_CONSULTATION_PROGRESS },
    // Averaged from real review documents; null when the doctor has none.
    averageRating: ratingSummary.averageRating,
    ratingCount: ratingSummary.totalReviews,
  };

  return {
    summary,
    monthlyAppointmentVolume: monthlyVolume,
    monthlyRevenue: monthlyRevenueRows[0]?.months ?? [],
  };
};

/** Shape produced by the admin appointments `$facet` pipeline. */
interface AdminAppointmentsFacetResult {
  totals: { totalBookings: number }[];
  bookingStatus: AdminStatusMetric[];
  consultationsBySpecialty: AdminSpecialtyMetric[];
}

/** Shape produced by the admin payments `$facet` pipeline. */
interface AdminPaymentsFacetResult {
  totals: { totalRevenueBDT: number }[];
  paymentStatus: AdminStatusMetric[];
}

type MonthlyTrendsAggregationResult = AdminMonthlyTrend;

interface ActiveUsersAggregationResult {
  activeUsers: number;
}

interface VerifiedSpecialistsAggregationResult {
  verifiedSpecialists: number;
}

/**
 * Platform-wide appointment analytics in one pass.
 *
 * `$facet` - computes independent figures from the same appointment scan:
 *            the booking total, the status distribution, and appointments
 *            per doctor department (joined through `doctor_profiles`).
 */
const buildAdminAppointmentsPipeline = (nowMinuteKey: string): Document[] => [
  {
    $set: {
      effectiveStatus: computedAppointmentStatusExpression(nowMinuteKey),
    },
  },
  {
    $facet: {
      totals: [{ $count: "totalBookings" }],
      bookingStatus: [
        { $group: { _id: "$effectiveStatus", count: { $sum: 1 } } },
        { $match: { _id: { $type: "string" } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
        { $sort: { status: 1 } },
      ],
      consultationsBySpecialty: [
        {
          $lookup: {
            from: DOCTOR_COLLECTION,
            localField: "doctorId",
            foreignField: "_id",
            as: "doctor",
          },
        },
        { $unwind: "$doctor" },
        { $match: { "doctor.department": { $type: "string" } } },
        { $group: { _id: "$doctor.department", consultations: { $sum: 1 } } },
        { $project: { _id: 0, specialty: "$_id", consultations: 1 } },
        { $sort: { consultations: -1, specialty: 1 } },
      ],
    },
  },
];

/**
 * Platform-wide payment analytics in one pass.
 *
 * `$facet` - computes the paid revenue total (minor units converted to BDT)
 *            and the payment status distribution from the same scan.
 */
const buildAdminPaymentsPipeline = (): Document[] => [
  {
    $facet: {
      totals: [
        { $match: { status: "paid" } },
        {
          $group: {
            _id: null,
            revenueMinor: { $sum: { $toDouble: "$amount.amountMinor" } },
          },
        },
        {
          $project: {
            _id: 0,
            totalRevenueBDT: {
              $round: [{ $divide: ["$revenueMinor", 100] }, 2],
            },
          },
        },
      ],
      paymentStatus: [
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $match: { _id: { $type: "string" } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
        { $sort: { status: 1 } },
      ],
    },
  },
];

/**
 * Monthly bookings and paid revenue combined into one time series.
 *
 * `$project`   - turns each appointment into a `YYYY-MM` booking row.
 * `$unionWith` - appends each paid payment as a `YYYY-MM` revenue row.
 * `$group`     - merges both sources per month.
 * `$project`   - shapes the typed trend point (paisa converted to BDT).
 */
const buildAdminMonthlyTrendsPipeline = (): Document[] => [
  { $match: { date: { $type: "string" } } },
  {
    $project: {
      _id: 0,
      month: { $substrCP: ["$date", 0, 7] },
      bookings: { $literal: 1 },
      revenueMinor: { $literal: 0 },
    },
  },
  {
    $unionWith: {
      coll: PAYMENT_COLLECTION,
      pipeline: [
        { $match: { status: "paid" } },
        {
          $project: {
            _id: 0,
            month: {
              $dateToString: {
                format: "%Y-%m",
                date: { $ifNull: ["$receivedAt", "$timestamp"] },
              },
            },
            bookings: { $literal: 0 },
            revenueMinor: { $toDouble: "$amount.amountMinor" },
          },
        },
      ],
    },
  },
  { $match: { month: { $type: "string" } } },
  {
    $group: {
      _id: "$month",
      bookings: { $sum: "$bookings" },
      revenueMinor: { $sum: "$revenueMinor" },
    },
  },
  {
    $project: {
      _id: 0,
      month: "$_id",
      bookings: 1,
      revenueBDT: { $round: [{ $divide: ["$revenueMinor", 100] }, 2] },
    },
  },
  { $sort: { month: 1 } },
];

/** Active accounts: Better Auth users that are not banned. */
const buildActiveUsersPipeline = (): Document[] => [
  { $match: { banned: { $ne: true } } },
  { $count: "activeUsers" },
];

/** Specialists shown publicly: approved profiles with a verified badge. */
const buildVerifiedSpecialistsPipeline = (): Document[] => [
  { $match: { applicationStatus: "approved", isVerifiedBadge: true } },
  { $count: "verifiedSpecialists" },
];

/**
 * Builds the platform-wide admin analytics dashboard. Every figure is
 * calculated by MongoDB aggregation over the real collections; no mock data
 * and no client-supplied ids are used.
 */
export const getAdminAnalytics = async (db: Db): Promise<AdminAnalytics> => {
  const nowMinuteKey = toDhakaMinuteKey();
  const [
    appointmentRows,
    paymentRows,
    monthlyTrends,
    activeUserRows,
    verifiedSpecialistRows,
  ] = await Promise.all([
    getAppointmentCollection(db)
      .aggregate<AdminAppointmentsFacetResult>(
        buildAdminAppointmentsPipeline(nowMinuteKey),
      )
      .toArray(),
    getPaymentCollection(db)
      .aggregate<AdminPaymentsFacetResult>(buildAdminPaymentsPipeline())
      .toArray(),
    getAppointmentCollection(db)
      .aggregate<MonthlyTrendsAggregationResult>(
        buildAdminMonthlyTrendsPipeline(),
      )
      .toArray(),
    db
      .collection(BETTER_AUTH_USER_COLLECTION)
      .aggregate<ActiveUsersAggregationResult>(buildActiveUsersPipeline())
      .toArray(),
    getDoctorProfileCollection(db)
      .aggregate<VerifiedSpecialistsAggregationResult>(
        buildVerifiedSpecialistsPipeline(),
      )
      .toArray(),
  ]);

  const appointmentFacet = appointmentRows[0];
  const paymentFacet = paymentRows[0];

  const summary: AdminAnalyticsSummary = {
    totalRevenueBDT: paymentFacet?.totals[0]?.totalRevenueBDT ?? 0,
    totalBookings: appointmentFacet?.totals[0]?.totalBookings ?? 0,
    activeUsers: activeUserRows[0]?.activeUsers ?? 0,
    verifiedSpecialists: verifiedSpecialistRows[0]?.verifiedSpecialists ?? 0,
  };

  return {
    summary,
    bookingStatus: appointmentFacet?.bookingStatus ?? [],
    paymentStatus: paymentFacet?.paymentStatus ?? [],
    monthlyTrends,
    consultationsBySpecialty:
      appointmentFacet?.consultationsBySpecialty ?? [],
  };
};
