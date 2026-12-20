import { ObjectId } from "mongodb";

export type AdminValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface AdminDoctorListQuery {
  page: number;
  limit: number;
  search?: string;
}

export interface AdminDoctorApprovePayload {
  reviewNote?: string;
}

export interface AdminDoctorRejectPayload {
  reviewNote: string;
}

export interface AdminDoctorVerificationPayload {
  isVerifiedBadge: boolean;
}

/**
 * Approval accepts only an optional review note. Identity and lifecycle
 * fields (userId, role, applicationStatus, adminReview, ...) are server-owned
 * and rejected if a client tries to send them.
 */
export const adminDoctorApproveSchema = {
  allowedFields: ["reviewNote"] as const,
  maxReviewNoteLength: 500,
} as const;

/**
 * Rejection requires a review note so the applicant has an explanation.
 * Identity and lifecycle fields remain server-owned.
 */
export const adminDoctorRejectSchema = {
  allowedFields: ["reviewNote"] as const,
  maxReviewNoteLength: 500,
} as const;

/**
 * Verification badge updates accept only the badge flag. Account lifecycle
 * fields (accountStatus, applicationStatus, role, ...) remain server-owned.
 */
export const adminDoctorVerificationSchema = {
  allowedFields: ["isVerifiedBadge"] as const,
} as const;

export const adminDoctorListQuerySchema = {
  allowedFields: ["page", "limit", "search"] as const,
  defaults: {
    page: 1,
    limit: 10,
  },
  maxLimit: 50,
  maxSearchLength: 120,
} as const;

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parsePositiveInt = (
  value: unknown,
  field: "page" | "limit",
  fallback: number,
  max: number,
  errors: string[],
): number => {
  if (value === undefined || value === "") return fallback;
  const raw = Array.isArray(value) ? value[0] : value;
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

const parseSearch = (
  value: unknown,
  maxLength: number,
  errors: string[],
): string | undefined => {
  if (value === undefined || value === "") return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") {
    errors.push("Field 'search' must be a string.");
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    errors.push("Field 'search' must be a non-empty string.");
    return undefined;
  }
  if (trimmed.length > maxLength) {
    errors.push(`Field 'search' must be at most ${maxLength} characters.`);
    return undefined;
  }
  return trimmed;
};

/**
 * Validates a doctor profile id from the request path. Requires the canonical
 * 24-character hex form: `ObjectId.isValid` alone also accepts arbitrary
 * 12-character strings, which are not real ObjectId representations.
 */
export const parseAdminDoctorIdParam = (
  input: unknown,
): AdminValidationResult<ObjectId> => {
  const raw = Array.isArray(input) ? input[0] : input;

  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return { ok: false, errors: ["Field 'id' must be a valid MongoDB ObjectId."] };
  }

  return { ok: true, data: new ObjectId(raw) };
};

export const parseAdminDoctorApprovePayload = (
  input: unknown,
): AdminValidationResult<AdminDoctorApprovePayload> => {
  if (input === undefined) return { ok: true, data: {} };
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  const allowedFields = new Set<string>(adminDoctorApproveSchema.allowedFields);

  for (const key of Object.keys(input)) {
    if (!allowedFields.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }

  let reviewNote: string | undefined;
  if (input.reviewNote !== undefined) {
    if (typeof input.reviewNote !== "string") {
      errors.push("Field 'reviewNote' must be a string.");
    } else {
      const trimmed = input.reviewNote.trim();
      if (trimmed.length === 0) {
        errors.push("Field 'reviewNote' must be a non-empty string.");
      } else if (
        trimmed.length > adminDoctorApproveSchema.maxReviewNoteLength
      ) {
        errors.push(
          `Field 'reviewNote' must be at most ${adminDoctorApproveSchema.maxReviewNoteLength} characters.`,
        );
      } else {
        reviewNote = trimmed;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const data: AdminDoctorApprovePayload = {};
  if (reviewNote) data.reviewNote = reviewNote;
  return { ok: true, data };
};

export const parseAdminDoctorRejectPayload = (
  input: unknown,
): AdminValidationResult<AdminDoctorRejectPayload> => {
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  const allowedFields = new Set<string>(adminDoctorRejectSchema.allowedFields);

  for (const key of Object.keys(input)) {
    if (!allowedFields.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }

  let reviewNote: string | undefined;
  if (input.reviewNote === undefined) {
    errors.push("Field 'reviewNote' is required.");
  } else if (typeof input.reviewNote !== "string") {
    errors.push("Field 'reviewNote' must be a string.");
  } else {
    const trimmed = input.reviewNote.trim();
    if (trimmed.length === 0) {
      errors.push("Field 'reviewNote' must be a non-empty string.");
    } else if (trimmed.length > adminDoctorRejectSchema.maxReviewNoteLength) {
      errors.push(
        `Field 'reviewNote' must be at most ${adminDoctorRejectSchema.maxReviewNoteLength} characters.`,
      );
    } else {
      reviewNote = trimmed;
    }
  }

  if (errors.length > 0 || !reviewNote) {
    return { ok: false, errors };
  }

  return { ok: true, data: { reviewNote } };
};

export const parseAdminDoctorVerificationPayload = (
  input: unknown,
): AdminValidationResult<AdminDoctorVerificationPayload> => {
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  const allowedFields = new Set<string>(
    adminDoctorVerificationSchema.allowedFields,
  );

  for (const key of Object.keys(input)) {
    if (!allowedFields.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }

  if (input.isVerifiedBadge === undefined) {
    errors.push("Field 'isVerifiedBadge' is required.");
  } else if (typeof input.isVerifiedBadge !== "boolean") {
    errors.push("Field 'isVerifiedBadge' must be a boolean.");
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    data: { isVerifiedBadge: input.isVerifiedBadge as boolean },
  };
};

export const parseAdminDoctorListQuery = (
  input: unknown,
): AdminValidationResult<AdminDoctorListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  const allowedFields = new Set<string>(adminDoctorListQuerySchema.allowedFields);

  for (const key of Object.keys(source)) {
    if (!allowedFields.has(key)) {
      errors.push(`Field '${key}' is not allowed.`);
    }
  }

  const page = parsePositiveInt(
    source.page,
    "page",
    adminDoctorListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    adminDoctorListQuerySchema.defaults.limit,
    adminDoctorListQuerySchema.maxLimit,
    errors,
  );
  const search = parseSearch(
    source.search,
    adminDoctorListQuerySchema.maxSearchLength,
    errors,
  );

  if (errors.length > 0) return { ok: false, errors };

  const data: AdminDoctorListQuery = { page, limit };
  if (search) data.search = search;
  return { ok: true, data };
};
