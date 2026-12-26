import { ObjectId } from "mongodb";
import type {
  DoctorDepartment,
  DoctorProfileCreateInput,
} from "./doctor.interface.ts";
import { isSafeProfileImageReference } from "../../utils/image-url.js";

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export const PROTECTED_DOCTOR_FIELDS = [
  "userId",
  "applicationStatus",
  "accountStatus",
  "isVerifiedBadge",
  "adminReview",
  "licenseDocumentRef",
  "profileCompleted",
] as const;

const CREATE_ALLOWED_FIELDS = [
  "department",
  "specialtyTitle",
  "qualifications",
  "yearsOfExperience",
  "professionalDescription",
  "consultationFeeBDT",
  "medicalLicenseNumber",
  "medicalLicenseUrl",
  "profileImagePath",
  "city",
  "clinicAffiliation",
] as const;

const UPDATE_ALLOWED_FIELDS = CREATE_ALLOWED_FIELDS;

const DOCTOR_LIST_SORT_OPTIONS = [
  "newest",
  "oldest",
  "fee_asc",
  "fee_desc",
  "experience_desc",
] as const;

export type DoctorListSort = (typeof DOCTOR_LIST_SORT_OPTIONS)[number];

export interface DoctorProfileCreatePayload {
  department: DoctorDepartment;
  specialtyTitle: string;
  qualifications: string[];
  yearsOfExperience: number;
  professionalDescription?: string;
  consultationFeeBDT: number;
  medicalLicenseNumber: string;
  medicalLicenseUrl: string;
  profileImagePath?: string;
  city: string;
  clinicAffiliation?: string;
}

export type DoctorProfileUpdatePayload = Partial<DoctorProfileCreatePayload>;

export interface DoctorListQuery {
  page: number;
  limit: number;
  search?: string;
  department?: DoctorDepartment;
  specialty?: string;
  city?: string;
  minFee?: number;
  maxFee?: number;
  verified?: boolean;
  sort: DoctorListSort;
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asTrimmedString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeLicenseNumber = (value: string): string =>
  value.trim().toUpperCase().replace(/\s+/g, " ");

const hasProtectedFields = (payload: UnknownRecord, errors: string[]) => {
  for (const field of PROTECTED_DOCTOR_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      errors.push(`Field '${field}' is not allowed.`);
    }
  }
};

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

const parseDepartment = (
  value: unknown,
  errors: string[],
  required: boolean,
): DoctorDepartment | undefined => {
  if (value === undefined) {
    if (required) errors.push("Field 'department' is required.");
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push("Field 'department' must be a string.");
    return undefined;
  }
  const normalized = value.trim();
  if (normalized.length === 0) {
    errors.push("Field 'department' must be a non-empty string.");
    return undefined;
  }
  // Active-department membership is validated against MongoDB in the service layer.
  return normalized;
};

const parseRequiredString = (
  payload: UnknownRecord,
  field: keyof DoctorProfileCreatePayload,
  errors: string[],
  min = 1,
  max = 200,
): string | undefined => {
  const raw = payload[field];
  if (raw === undefined) {
    errors.push(`Field '${String(field)}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push(`Field '${String(field)}' must be a string.`);
    return undefined;
  }
  const value = raw.trim();
  if (value.length < min) {
    errors.push(`Field '${String(field)}' must be at least ${min} character(s).`);
    return undefined;
  }
  if (value.length > max) {
    errors.push(`Field '${String(field)}' must be at most ${max} character(s).`);
    return undefined;
  }
  return value;
};

const parseOptionalString = (
  payload: UnknownRecord,
  field: keyof DoctorProfileCreatePayload,
  errors: string[],
  min = 1,
  max = 200,
): string | undefined => {
  const raw = payload[field];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    errors.push(`Field '${String(field)}' must be a string.`);
    return undefined;
  }
  const value = raw.trim();
  if (value.length < min) {
    errors.push(`Field '${String(field)}' must be at least ${min} character(s).`);
    return undefined;
  }
  if (value.length > max) {
    errors.push(`Field '${String(field)}' must be at most ${max} character(s).`);
    return undefined;
  }
  return value;
};

const parseQualifications = (
  payload: UnknownRecord,
  errors: string[],
  required: boolean,
): string[] | undefined => {
  const raw = payload.qualifications;
  if (raw === undefined) {
    if (required) errors.push("Field 'qualifications' is required.");
    return undefined;
  }
  if (!Array.isArray(raw)) {
    errors.push("Field 'qualifications' must be an array of strings.");
    return undefined;
  }
  if (raw.length === 0) {
    errors.push("Field 'qualifications' must contain at least one qualification.");
    return undefined;
  }
  if (raw.some((item) => typeof item !== "string")) {
    errors.push("Field 'qualifications' must contain only strings.");
    return undefined;
  }
  const values = (raw as string[]).map((item) => item.trim());
  if (values.some((item) => item.length < 2 || item.length > 120)) {
    errors.push("Each qualification must be between 2 and 120 characters.");
    return undefined;
  }
  return values;
};

const parseYearsOfExperience = (
  payload: UnknownRecord,
  errors: string[],
  required: boolean,
): number | undefined => {
  const raw = payload.yearsOfExperience;
  if (raw === undefined) {
    if (required) errors.push("Field 'yearsOfExperience' is required.");
    return undefined;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    errors.push("Field 'yearsOfExperience' must be an integer.");
    return undefined;
  }
  if (raw < 0 || raw > 80) {
    errors.push("Field 'yearsOfExperience' must be between 0 and 80.");
    return undefined;
  }
  return raw;
};

const parseConsultationFeeBDT = (
  payload: UnknownRecord,
  errors: string[],
  required: boolean,
): number | undefined => {
  const raw = payload.consultationFeeBDT;
  if (raw === undefined) {
    if (required) errors.push("Field 'consultationFeeBDT' is required.");
    return undefined;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    errors.push("Field 'consultationFeeBDT' must be a number.");
    return undefined;
  }
  if (raw < 0 || raw > 100000) {
    errors.push("Field 'consultationFeeBDT' must be between 0 and 100000.");
    return undefined;
  }
  return raw;
};

const parseProfileImagePath = (
  payload: UnknownRecord,
  errors: string[],
): string | undefined => {
  const raw = payload.profileImagePath;
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    errors.push("Field 'profileImagePath' must be a string.");
    return undefined;
  }
  const value = raw.trim();
  if (!isSafeProfileImageReference(value)) {
    errors.push(
      "Field 'profileImagePath' must be a safe root-relative public asset path or an ImgBB image URL (e.g. /doctors/name.jpg or https://i.ibb.co/...).",
    );
    return undefined;
  }
  return value;
};

const parseMedicalLicenseUrl = (
  payload: UnknownRecord,
  errors: string[],
  required: boolean,
): string | undefined => {
  const raw = payload.medicalLicenseUrl;
  if (raw === undefined) {
    if (required) errors.push("Field 'medicalLicenseUrl' is required.");
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push("Field 'medicalLicenseUrl' must be a string.");
    return undefined;
  }
  const value = raw.trim();
  if (value.length === 0) {
    errors.push("Field 'medicalLicenseUrl' must be a non-empty string.");
    return undefined;
  }
  if (!isSafeProfileImageReference(value)) {
    errors.push(
      "Field 'medicalLicenseUrl' must be a safe root-relative public asset path or an ImgBB image URL (e.g. /licenses/name.jpg or https://i.ibb.co/...).",
    );
    return undefined;
  }
  return value;
};

const parseMedicalLicenseNumber = (
  payload: UnknownRecord,
  errors: string[],
  required: boolean,
): string | undefined => {
  const raw = payload.medicalLicenseNumber;
  if (raw === undefined) {
    if (required) errors.push("Field 'medicalLicenseNumber' is required.");
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push("Field 'medicalLicenseNumber' must be a string.");
    return undefined;
  }
  const value = normalizeLicenseNumber(raw);
  if (value.length < 5 || value.length > 50) {
    errors.push(
      "Field 'medicalLicenseNumber' must be between 5 and 50 characters after normalization.",
    );
    return undefined;
  }
  if (!/^[A-Z0-9\- /]+$/.test(value)) {
    errors.push("Field 'medicalLicenseNumber' contains invalid characters.");
    return undefined;
  }
  return value;
};

export const doctorCreateSchema = {
  allowedFields: CREATE_ALLOWED_FIELDS,
  requiredFields: [
    "department",
    "specialtyTitle",
    "qualifications",
    "yearsOfExperience",
    "consultationFeeBDT",
    "medicalLicenseNumber",
    "medicalLicenseUrl",
    "city",
  ] as const,
  protectedFields: PROTECTED_DOCTOR_FIELDS,
} as const;

export const doctorUpdateSchema = {
  allowedFields: UPDATE_ALLOWED_FIELDS,
  protectedFields: PROTECTED_DOCTOR_FIELDS,
} as const;

const isBoundedTrimmedString = (
  value: unknown,
  min: number,
  max: number,
): boolean => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max;
};

/**
 * Determines whether a doctor profile has all required professional fields
 * with complete, valid values. Optional profile fields (professional
 * description, profile image, clinic affiliation) and admin-controlled fields
 * do not affect completion, so legacy profiles remain valid.
 */
export const isDoctorProfileComplete = (
  profile: Partial<Record<keyof DoctorProfileCreatePayload, unknown>>,
): boolean => {
  if (!isBoundedTrimmedString(profile.department, 1, Number.POSITIVE_INFINITY)) {
    return false;
  }
  if (!isBoundedTrimmedString(profile.specialtyTitle, 2, 120)) {
    return false;
  }

  const qualifications = profile.qualifications;
  if (!Array.isArray(qualifications) || qualifications.length === 0) {
    return false;
  }
  if (
    qualifications.some(
      (item) => !isBoundedTrimmedString(item, 2, 120),
    )
  ) {
    return false;
  }

  const yearsOfExperience = profile.yearsOfExperience;
  if (
    typeof yearsOfExperience !== "number" ||
    !Number.isFinite(yearsOfExperience) ||
    !Number.isInteger(yearsOfExperience) ||
    yearsOfExperience < 0 ||
    yearsOfExperience > 80
  ) {
    return false;
  }

  const consultationFeeBDT = profile.consultationFeeBDT;
  if (
    typeof consultationFeeBDT !== "number" ||
    !Number.isFinite(consultationFeeBDT) ||
    consultationFeeBDT < 0 ||
    consultationFeeBDT > 100000
  ) {
    return false;
  }

  if (typeof profile.medicalLicenseNumber !== "string") {
    return false;
  }
  const normalizedLicense = normalizeLicenseNumber(profile.medicalLicenseNumber);
  if (normalizedLicense.length < 5 || normalizedLicense.length > 50) {
    return false;
  }
  if (!/^[A-Z0-9\- /]+$/.test(normalizedLicense)) {
    return false;
  }

  if (!isBoundedTrimmedString(profile.city, 2, 80)) {
    return false;
  }

  return true;
};

export const doctorListQuerySchema = {
  allowedFields: [
    "page",
    "limit",
    "search",
    "department",
    "specialty",
    "city",
    "location",
    "minFee",
    "maxFee",
    "verified",
    "sort",
  ] as const,
  sortOptions: DOCTOR_LIST_SORT_OPTIONS,
  defaults: {
    page: 1,
    limit: 10,
    sort: "newest" as DoctorListSort,
  },
  maxLimit: 50,
} as const;


export const parseDoctorIdParam = (
  input: unknown,
): ValidationResult<ObjectId> => {
  const raw = Array.isArray(input) ? input[0] : input;

  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return { ok: false, errors: ["Field 'id' must be a valid MongoDB ObjectId."] };
  }

  return { ok: true, data: new ObjectId(raw) };
};

export const parseDoctorCreatePayload = (
  input: unknown,
): ValidationResult<DoctorProfileCreatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasProtectedFields(input, errors);
  hasOnlyAllowedFields(input, CREATE_ALLOWED_FIELDS, errors);

  const department = parseDepartment(input.department, errors, true);
  const specialtyTitle = parseRequiredString(input, "specialtyTitle", errors, 2, 120);
  const qualifications = parseQualifications(input, errors, true);
  const yearsOfExperience = parseYearsOfExperience(input, errors, true);
  const professionalDescription = parseOptionalString(
    input,
    "professionalDescription",
    errors,
    20,
    2000,
  );
  const consultationFeeBDT = parseConsultationFeeBDT(input, errors, true);
  const medicalLicenseNumber = parseMedicalLicenseNumber(input, errors, true);
  const medicalLicenseUrl = parseMedicalLicenseUrl(input, errors, true);
  const profileImagePath = parseProfileImagePath(input, errors);
  const city = parseRequiredString(input, "city", errors, 2, 80);
  const clinicAffiliation = parseOptionalString(
    input,
    "clinicAffiliation",
    errors,
    2,
    160,
  );

  if (
    errors.length > 0 ||
    !department ||
    !specialtyTitle ||
    !qualifications ||
    yearsOfExperience === undefined ||
    consultationFeeBDT === undefined ||
    !medicalLicenseNumber ||
    !medicalLicenseUrl ||
    !city
  ) {
    return { ok: false, errors };
  }

  const data: DoctorProfileCreatePayload = {
    department,
    specialtyTitle,
    qualifications,
    yearsOfExperience,
    consultationFeeBDT,
    medicalLicenseNumber,
    medicalLicenseUrl,
    city,
  };

  if (professionalDescription !== undefined) {
    data.professionalDescription = professionalDescription;
  }
  if (profileImagePath !== undefined) data.profileImagePath = profileImagePath;
  if (clinicAffiliation !== undefined) data.clinicAffiliation = clinicAffiliation;

  return { ok: true, data };
};

export const parseDoctorUpdatePayload = (
  input: unknown,
): ValidationResult<DoctorProfileUpdatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasProtectedFields(input, errors);
  hasOnlyAllowedFields(input, UPDATE_ALLOWED_FIELDS, errors);

  const data: DoctorProfileUpdatePayload = {};

  if (input.department !== undefined) {
    const department = parseDepartment(input.department, errors, false);
    if (department) data.department = department;
  }
  if (input.specialtyTitle !== undefined) {
    const v = parseOptionalString(input, "specialtyTitle", errors, 2, 120);
    if (v !== undefined) data.specialtyTitle = v;
  }
  if (input.qualifications !== undefined) {
    const v = parseQualifications(input, errors, false);
    if (v !== undefined) data.qualifications = v;
  }
  if (input.yearsOfExperience !== undefined) {
    const v = parseYearsOfExperience(input, errors, false);
    if (v !== undefined) data.yearsOfExperience = v;
  }
  if (input.professionalDescription !== undefined) {
    const v = parseOptionalString(input, "professionalDescription", errors, 20, 2000);
    if (v !== undefined) data.professionalDescription = v;
  }
  if (input.consultationFeeBDT !== undefined) {
    const v = parseConsultationFeeBDT(input, errors, false);
    if (v !== undefined) data.consultationFeeBDT = v;
  }
  if (input.medicalLicenseNumber !== undefined) {
    const v = parseMedicalLicenseNumber(input, errors, false);
    if (v !== undefined) data.medicalLicenseNumber = v;
  }
  if (input.medicalLicenseUrl !== undefined) {
    const v = parseMedicalLicenseUrl(input, errors, false);
    if (v !== undefined) data.medicalLicenseUrl = v;
  }
  if (input.profileImagePath !== undefined) {
    const v = parseProfileImagePath(input, errors);
    if (v !== undefined) data.profileImagePath = v;
  }
  if (input.city !== undefined) {
    const v = parseOptionalString(input, "city", errors, 2, 80);
    if (v !== undefined) data.city = v;
  }
  if (input.clinicAffiliation !== undefined) {
    const v = parseOptionalString(input, "clinicAffiliation", errors, 2, 160);
    if (v !== undefined) data.clinicAffiliation = v;
  }

  if (Object.keys(data).length === 0) {
    errors.push("At least one valid field must be provided for update.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data };
};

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

const parseOptionalQueryString = (
  source: UnknownRecord,
  field: "search" | "specialty" | "city" | "location",
  maxLength: number,
  errors: string[],
): string | undefined => {
  const rawValue = source[field];
  if (rawValue === undefined || rawValue === "") return undefined;
  const raw = Array.isArray(rawValue) ? rawValue[0] : rawValue;
  const value = asTrimmedString(raw);
  if (!value) {
    errors.push(`Field '${field}' must be a non-empty string.`);
    return undefined;
  }
  if (value.length > maxLength) {
    errors.push(`Field '${field}' must be at most ${maxLength} characters.`);
    return undefined;
  }
  return value;
};

const parseOptionalFee = (
  source: UnknownRecord,
  field: "minFee" | "maxFee",
  errors: string[],
): number | undefined => {
  const rawValue = source[field];
  if (rawValue === undefined || rawValue === "") return undefined;
  const raw = Array.isArray(rawValue) ? rawValue[0] : rawValue;
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw)
        : NaN;
  if (!Number.isFinite(n)) {
    errors.push(`Field '${field}' must be a valid number.`);
    return undefined;
  }
  if (n < 0 || n > 100000) {
    errors.push(`Field '${field}' must be between 0 and 100000.`);
    return undefined;
  }
  return n;
};

export const parseDoctorListQuery = (
  input: unknown,
): ValidationResult<DoctorListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, doctorListQuerySchema.allowedFields, errors);

  const page = parsePositiveInt(
    source.page,
    "page",
    doctorListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    doctorListQuerySchema.defaults.limit,
    doctorListQuerySchema.maxLimit,
    errors,
  );

  let department: DoctorDepartment | undefined;
  if (source.department !== undefined && source.department !== "") {
    const raw = Array.isArray(source.department) ? source.department[0] : source.department;
    if (typeof raw !== "string") {
      errors.push("Field 'department' must be a string.");
    } else {
      const trimmed = raw.trim();
      if (trimmed.length === 0) {
        errors.push("Field 'department' must be a non-empty string.");
      } else {
        department = trimmed;
      }
    }
  }

  const search = parseOptionalQueryString(source, "search", 120, errors);
  const specialty = parseOptionalQueryString(source, "specialty", 120, errors);
  const city = parseOptionalQueryString(source, "city", 80, errors);
  const location = parseOptionalQueryString(source, "location", 80, errors);
  const minFee = parseOptionalFee(source, "minFee", errors);
  const maxFee = parseOptionalFee(source, "maxFee", errors);

  let verified: boolean | undefined;
  if (source.verified !== undefined && source.verified !== "") {
    const raw = Array.isArray(source.verified)
      ? source.verified[0]
      : source.verified;
    const normalized =
      typeof raw === "string" ? raw.trim().toLowerCase() : raw;
    if (normalized === "true" || normalized === true) {
      verified = true;
    } else if (normalized === "false" || normalized === false) {
      verified = false;
    } else {
      errors.push("Field 'verified' must be 'true' or 'false'.");
    }
  }

  if (minFee !== undefined && maxFee !== undefined && minFee > maxFee) {
    errors.push("Field 'minFee' must be less than or equal to 'maxFee'.");
  }

  let sort: DoctorListSort = doctorListQuerySchema.defaults.sort;
  if (source.sort !== undefined && source.sort !== "") {
    const raw = Array.isArray(source.sort) ? source.sort[0] : source.sort;
    if (
      typeof raw !== "string" ||
      !DOCTOR_LIST_SORT_OPTIONS.includes(raw.trim() as DoctorListSort)
    ) {
      errors.push(
        `Field 'sort' must be one of: ${DOCTOR_LIST_SORT_OPTIONS.join(", ")}.`,
      );
    } else {
      sort = raw.trim() as DoctorListSort;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const resolvedCity = city ?? location;
  const data: DoctorListQuery = { page, limit, sort };
  if (search) data.search = search;
  if (department) data.department = department;
  if (specialty) data.specialty = specialty;
  if (resolvedCity) data.city = resolvedCity;
  if (minFee !== undefined) data.minFee = minFee;
  if (maxFee !== undefined) data.maxFee = maxFee;
  if (verified !== undefined) data.verified = verified;
  return { ok: true, data };
};

// Compile-time guard: create payload stays aligned with allowed domain fields.
// (userId is intentionally server-injected and not part of request payload validation.)
type _CreatePayloadMustBeSubset = Exclude<
  keyof DoctorProfileCreatePayload,
  keyof Omit<DoctorProfileCreateInput, "userId">
> extends never
  ? true
  : never;
