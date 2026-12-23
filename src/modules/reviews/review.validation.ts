import { ObjectId } from "mongodb";

export type ReviewValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

/**
 * Server-derived fields (`doctorId`, `patientUserId`, `isApproved`, ...) are
 * deliberately absent: a client may only choose the appointment, the rating
 * and the text. Any other field is rejected.
 */
export interface ReviewCreatePayload {
  appointmentId: ObjectId;
  rating: number;
  comment: string;
}

export interface ReviewListQuery {
  page: number;
  limit: number;
}

export interface FeaturedReviewQuery {
  limit: number;
}

export const reviewCreateSchema = {
  allowedFields: ["appointmentId", "rating", "comment"] as const,
  requiredFields: ["appointmentId", "rating", "comment"] as const,
  minRating: 1,
  maxRating: 5,
  maxCommentLength: 500,
} as const;

export const reviewListQuerySchema = {
  allowedFields: ["page", "limit"] as const,
  defaults: { page: 1, limit: 10 },
  maxLimit: 50,
} as const;

export const featuredReviewQuerySchema = {
  allowedFields: ["limit"] as const,
  defaults: { limit: 6 },
  maxLimit: 20,
} as const;

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asSingle = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value;

const hasOnlyAllowedFields = (
  payload: UnknownRecord,
  allowed: readonly string[],
  errors: string[],
) => {
  const allowedSet = new Set<string>(allowed);
  for (const key of Object.keys(payload)) {
    if (!allowedSet.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }
};

const parsePositiveInt = (
  value: unknown,
  field: "page" | "limit",
  fallback: number,
  max: number,
  errors: string[],
): number => {
  if (value === undefined || value === "") return fallback;
  const raw = asSingle(value);
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw)
        : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    errors.push(`Field '${field}' must be a positive integer.`);
    return fallback;
  }
  if (n > max) {
    errors.push(`Field '${field}' must be less than or equal to ${max}.`);
    return fallback;
  }
  return n;
};

/**
 * Validates a specialist id from the request path. Requires the canonical
 * 24-character hex ObjectId form.
 */
export const parseDoctorIdParam = (
  input: unknown,
): ReviewValidationResult<ObjectId> => {
  const raw = asSingle(input);
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return {
      ok: false,
      errors: ["Field 'id' must be a valid MongoDB ObjectId."],
    };
  }
  return { ok: true, data: new ObjectId(raw) };
};

export const parseReviewCreatePayload = (
  input: unknown,
): ReviewValidationResult<ReviewCreatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, reviewCreateSchema.allowedFields, errors);

  let appointmentId: ObjectId | undefined;
  if (input.appointmentId === undefined) {
    errors.push("Field 'appointmentId' is required.");
  } else if (
    typeof input.appointmentId !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(input.appointmentId)
  ) {
    errors.push("Field 'appointmentId' must be a valid MongoDB ObjectId.");
  } else {
    appointmentId = new ObjectId(input.appointmentId);
  }

  let rating: number | undefined;
  if (input.rating === undefined) {
    errors.push("Field 'rating' is required.");
  } else if (
    typeof input.rating !== "number" ||
    !Number.isInteger(input.rating) ||
    input.rating < reviewCreateSchema.minRating ||
    input.rating > reviewCreateSchema.maxRating
  ) {
    errors.push(
      `Field 'rating' must be an integer between ${reviewCreateSchema.minRating} and ${reviewCreateSchema.maxRating}.`,
    );
  } else {
    rating = input.rating;
  }

  let comment: string | undefined;
  if (input.comment === undefined || input.comment === null) {
    errors.push("Field 'comment' is required.");
  } else if (typeof input.comment !== "string") {
    errors.push("Field 'comment' must be a string.");
  } else {
    const trimmed = input.comment.trim();
    if (trimmed.length === 0) {
      errors.push("Field 'comment' is required.");
    } else if (trimmed.length > reviewCreateSchema.maxCommentLength) {
      errors.push(
        `Field 'comment' must be at most ${reviewCreateSchema.maxCommentLength} characters.`,
      );
    } else {
      comment = trimmed;
    }
  }

  if (errors.length > 0 || !appointmentId || rating === undefined || !comment) {
    return { ok: false, errors };
  }

  return { ok: true, data: { appointmentId, rating, comment } };
};

export const parseReviewListQuery = (
  input: unknown,
): ReviewValidationResult<ReviewListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, reviewListQuerySchema.allowedFields, errors);

  const page = parsePositiveInt(
    source.page,
    "page",
    reviewListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    reviewListQuerySchema.defaults.limit,
    reviewListQuerySchema.maxLimit,
    errors,
  );

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { page, limit } };
};

export const parseFeaturedReviewQuery = (
  input: unknown,
): ReviewValidationResult<FeaturedReviewQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, featuredReviewQuerySchema.allowedFields, errors);

  const limit = parsePositiveInt(
    source.limit,
    "limit",
    featuredReviewQuerySchema.defaults.limit,
    featuredReviewQuerySchema.maxLimit,
    errors,
  );

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { limit } };
};
