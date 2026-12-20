export type AdminValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface AdminDoctorListQuery {
  page: number;
  limit: number;
  search?: string;
}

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
