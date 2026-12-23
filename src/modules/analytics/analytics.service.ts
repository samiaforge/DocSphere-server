import { ObjectId, type Db, type Document } from "mongodb";
import {
  APPOINTMENT_COLLECTION,
  getAppointmentCollection,
} from "../appointments/appointment.model.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import {
  getPaymentCollection,
  PAYMENT_COLLECTION,
} from "../payments/payment.model.ts";
import type {
  MonthlyAppointmentVolumePoint,
  MonthlyRevenuePoint,
  OperatorAnalytics,
  OperatorAnalyticsSummary,
} from "./analytics.interface.ts";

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
const buildSummaryPipeline = (doctorId: ObjectId): Document[] => [
  {
    $match: {
      doctorId,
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
      pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
      inProgress: {
        $sum: { $cond: [{ $eq: ["$status", "in-progress"] }, 1, 0] },
      },
      completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
      cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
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

  const [summaryRows, monthlyVolume, monthlyRevenueRows] = await Promise.all([
    getAppointmentCollection(db)
      .aggregate<OperatorSummaryAggregationResult>(
        buildSummaryPipeline(doctor._id),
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
  ]);

  const summaryRow = summaryRows[0];

  const summary: OperatorAnalyticsSummary = {
    doctorId: doctor._id.toHexString(),
    totalRevenueBDT: summaryRow?.totalRevenueBDT ?? 0,
    totalAppointments: summaryRow?.totalAppointments ?? 0,
    completedConsultations: summaryRow?.completedConsultations ?? 0,
    consultationProgress:
      summaryRow?.consultationProgress ?? { ...EMPTY_CONSULTATION_PROGRESS },
    // No patient review collection exists yet, so real review records cannot
    // be averaged. `null` is the documented "unavailable" value.
    averageRating: null,
    ratingCount: 0,
  };

  return {
    summary,
    monthlyAppointmentVolume: monthlyVolume,
    monthlyRevenue: monthlyRevenueRows[0]?.months ?? [],
  };
};
