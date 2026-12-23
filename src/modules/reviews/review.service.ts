import {
  ObjectId,
  type Db,
  type Filter,
  type WithId,
} from "mongodb";
import { getAppointmentCollection } from "../appointments/appointment.model.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type {
  DoctorRatingSummary,
  FeaturedReviewView,
  Review,
  ReviewDoctorSummary,
  ReviewListMeta,
  ReviewListResult,
  ReviewPublicView,
} from "./review.interface.ts";
import { getReviewCollection } from "./review.model.ts";
import type {
  ReviewCreatePayload,
  ReviewListQuery,
} from "./review.validation.ts";

export type ReviewServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class ReviewServiceError extends Error {
  statusCode: number;
  code: ReviewServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: ReviewServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ReviewServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const BETTER_AUTH_USER_COLLECTION = "user" as const;

type BetterAuthUserRecord = {
  _id: ObjectId | string;
  name?: unknown;
};

const toObjectId = (value: string | ObjectId, fieldName: string): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw new ReviewServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

const toNullableString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const buildMeta = (
  page: number,
  limit: number,
  total: number,
): ReviewListMeta => {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  };
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Resolves display names from the Better Auth user collection. The adapter
 * normally stores ids as ObjectIds, but imported or older data can keep the
 * 24-char hex string form, so both are matched.
 */
const resolveUserNames = async (
  db: Db,
  userIds: ObjectId[],
): Promise<Map<string, string | null>> => {
  const uniqueIds = [
    ...new Map(userIds.map((id) => [id.toString(), id])).values(),
  ];
  const nameByUserId = new Map<string, string | null>();

  if (uniqueIds.length === 0) return nameByUserId;

  const idMatchers: Array<ObjectId | string> = uniqueIds.flatMap((id) => [
    id,
    id.toHexString(),
  ]);

  const users = await db
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find({ _id: { $in: idMatchers } }, { projection: { _id: 1, name: 1 } })
    .toArray();

  for (const user of users) {
    nameByUserId.set(user._id.toString(), toNullableString(user.name));
  }

  return nameByUserId;
};

/** Joins review documents with the patient's public display name. */
const buildPublicReviewViews = async (
  db: Db,
  reviews: Array<WithId<Review>>,
): Promise<ReviewPublicView[]> => {
  if (reviews.length === 0) return [];

  const nameByUserId = await resolveUserNames(
    db,
    reviews.map((review) => review.patientUserId),
  );

  return reviews.map((review) => ({
    _id: review._id,
    rating: review.rating,
    comment: review.comment,
    patientName: nameByUserId.get(review.patientUserId.toString()) ?? null,
    createdAt: review.createdAt,
  }));
};

/** Public display data for the specialists referenced by featured reviews. */
const resolveDoctorSummaries = async (
  db: Db,
  doctorIds: ObjectId[],
): Promise<Map<string, ReviewDoctorSummary>> => {
  const uniqueIds = [
    ...new Map(doctorIds.map((id) => [id.toString(), id])).values(),
  ];
  const summaryById = new Map<string, ReviewDoctorSummary>();

  if (uniqueIds.length === 0) return summaryById;

  const doctors = await getDoctorProfileCollection(db)
    .find(
      { _id: { $in: uniqueIds } },
      {
        projection: {
          _id: 1,
          userId: 1,
          specialtyTitle: 1,
          department: 1,
          profileImagePath: 1,
        },
      },
    )
    .toArray();

  const nameByUserId = await resolveUserNames(
    db,
    doctors.map((doctor) => doctor.userId),
  );

  for (const doctor of doctors) {
    summaryById.set(doctor._id.toString(), {
      _id: doctor._id,
      name: nameByUserId.get(doctor.userId.toString()) ?? null,
      specialtyTitle: doctor.specialtyTitle,
      department: doctor.department,
      profileImagePath: toNullableString(doctor.profileImagePath),
    });
  }

  return summaryById;
};

/**
 * Submits a review for one of the authenticated patient's completed
 * appointments.
 *
 * Ownership and doctor association are proven from MongoDB, never from the
 * request: the appointment must belong to the verified JWT user, it must be
 * completed, and the reviewed specialist is the appointment's doctor. The
 * unique appointment index prevents duplicate reviews even under races.
 */
export const createReview = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: ReviewCreatePayload,
): Promise<ReviewPublicView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );

  const appointment = await getAppointmentCollection(db).findOne(
    // Ownership is part of the query, so another patient's appointment is
    // indistinguishable from a missing one (same 404, no id probing).
    { _id: payload.appointmentId, patientUserId },
    { projection: { _id: 1, patientUserId: 1, doctorId: 1, status: 1 } },
  );

  if (!appointment) {
    throw new ReviewServiceError(404, "NOT_FOUND", "Appointment not found.");
  }

  if (appointment.status !== "completed") {
    throw new ReviewServiceError(
      409,
      "CONFLICT",
      "Only completed appointments can be reviewed.",
    );
  }

  const doctor = await getDoctorProfileCollection(db).findOne(
    { _id: appointment.doctorId },
    { projection: { _id: 1 } },
  );
  if (!doctor) {
    throw new ReviewServiceError(404, "NOT_FOUND", "Specialist not found.");
  }

  const collection = getReviewCollection(db);
  const existing = await collection.findOne(
    { appointmentId: appointment._id },
    { projection: { _id: 1 } },
  );
  if (existing) {
    throw new ReviewServiceError(
      409,
      "CONFLICT",
      "This appointment has already been reviewed.",
    );
  }

  const now = new Date();
  const doc: Omit<Review, "_id"> = {
    appointmentId: appointment._id,
    doctorId: appointment.doctorId,
    patientUserId,
    rating: payload.rating,
    comment: payload.comment,
    isApproved: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await collection.insertOne(doc as Review);
    const [view] = await buildPublicReviewViews(db, [
      { _id: result.insertedId, ...doc },
    ]);
    return view;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ReviewServiceError(
        409,
        "CONFLICT",
        "This appointment has already been reviewed.",
      );
    }
    throw error;
  }
};

/**
 * Public, paginated reviews of one specialist. The specialist must be
 * publicly visible (the same gate as the details endpoint), otherwise the
 * response is the same 404 as a missing id.
 */
export const listDoctorReviews = async (
  db: Db,
  doctorId: ObjectId,
  query: ReviewListQuery,
): Promise<ReviewListResult> => {
  const doctor = await getDoctorProfileCollection(db).findOne(
    {
      _id: doctorId,
      applicationStatus: "approved",
      accountStatus: "active",
      profileCompleted: true,
    },
    { projection: { _id: 1 } },
  );
  if (!doctor) {
    throw new ReviewServiceError(404, "NOT_FOUND", "Specialist not found.");
  }

  const collection = getReviewCollection(db);
  const filter: Filter<Review> = { doctorId, isApproved: true };
  const skip = (query.page - 1) * query.limit;

  const [total, reviews] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    data: await buildPublicReviewViews(db, reviews),
    meta: buildMeta(query.page, query.limit, total),
  };
};

/**
 * Approved public reviews for the Home page, highest rated first. The
 * specialist's public display data is joined for each entry.
 */
export const listFeaturedReviews = async (
  db: Db,
  limit: number,
): Promise<FeaturedReviewView[]> => {
  const reviews = await getReviewCollection(db)
    .find({ isApproved: true })
    .sort({ rating: -1, createdAt: -1, _id: -1 })
    .limit(limit)
    .toArray();

  if (reviews.length === 0) return [];

  const [publicViews, doctorById] = await Promise.all([
    buildPublicReviewViews(db, reviews),
    resolveDoctorSummaries(
      db,
      reviews.map((review) => review.doctorId),
    ),
  ]);

  return publicViews.map((view, index) => ({
    ...view,
    doctor: doctorById.get(reviews[index].doctorId.toString()) ?? null,
  }));
};

/**
 * Average rating and review count for one specialist, calculated by a
 * MongoDB aggregation over real review documents. Returns null/0 when the
 * specialist has no approved reviews.
 */
export const getDoctorRatingSummary = async (
  db: Db,
  doctorId: ObjectId,
): Promise<DoctorRatingSummary> => {
  const [row] = await getReviewCollection(db)
    .aggregate<{ averageRating: number; totalReviews: number }>([
      { $match: { doctorId, isApproved: true } },
      {
        $group: {
          _id: null,
          averageRating: { $avg: "$rating" },
          totalReviews: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          averageRating: { $round: ["$averageRating", 1] },
          totalReviews: 1,
        },
      },
    ])
    .toArray();

  return {
    averageRating: row?.averageRating ?? null,
    totalReviews: row?.totalReviews ?? 0,
  };
};
