import { ObjectId } from "mongodb";
import {
  SLOT_MODES,
  SLOT_STATUSES,
  type SlotMode,
  type SlotStatus,
} from "./slot.interface.ts";

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

/**
 * Statuses an operator may set directly. `booked` is server-controlled by the
 * booking flow and is rejected as client input.
 */
export const CLIENT_SLOT_STATUSES = ["available", "cancelled"] as const;

export type ClientSlotStatus = (typeof CLIENT_SLOT_STATUSES)[number];

export interface SlotCreatePayload {
  date: string;
  startTime: string;
  endTime: string;
  consultationFeeBDT: number;
  mode: SlotMode;
  status?: ClientSlotStatus;
}

export type SlotUpdatePayload = Partial<SlotCreatePayload>;

export interface SlotListQuery {
  page: number;
  limit: number;
  date?: string;
  mode?: SlotMode;
  status?: SlotStatus;
}

export interface AvailableSlotListQuery {
  page: number;
  limit: number;
  doctorId?: ObjectId;
  date?: string;
  mode?: SlotMode;
  department?: string;
}

const CREATE_ALLOWED_FIELDS = [
  "date",
  "startTime",
  "endTime",
  "consultationFeeBDT",
  "mode",
  "status",
] as const;

const UPDATE_ALLOWED_FIELDS = CREATE_ALLOWED_FIELDS;

const MY_SLOT_LIST_ALLOWED_FIELDS = [
  "page",
  "limit",
  "date",
  "mode",
  "status",
] as const;

const AVAILABLE_SLOT_LIST_ALLOWED_FIELDS = [
  "page",
  "limit",
  "doctorId",
  "date",
  "mode",
  "department",
] as const;

export const slotCreateSchema = {
  allowedFields: CREATE_ALLOWED_FIELDS,
  requiredFields: [
    "date",
    "startTime",
    "endTime",
    "consultationFeeBDT",
    "mode",
  ] as const,
  clientControlledStatuses: CLIENT_SLOT_STATUSES,
  serverControlledStatuses: ["booked"] as const,
} as const;

export const slotUpdateSchema = {
  allowedFields: UPDATE_ALLOWED_FIELDS,
  clientControlledStatuses: CLIENT_SLOT_STATUSES,
  serverControlledStatuses: ["booked"] as const,
} as const;

export const mySlotListQuerySchema = {
  allowedFields: MY_SLOT_LIST_ALLOWED_FIELDS,
  defaults: { page: 1, limit: 10 },
  maxLimit: 50,
} as const;

export const availableSlotListQuerySchema = {
  allowedFields: AVAILABLE_SLOT_LIST_ALLOWED_FIELDS,
  defaults: { page: 1, limit: 10 },
  maxLimit: 50,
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

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const parseDateField = (
  value: unknown,
  field: string,
  errors: string[],
  required: boolean,
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") {
    if (required) errors.push(`Field '${field}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }
  const normalized = raw.trim();
  if (!DATE_PATTERN.test(normalized)) {
    errors.push(`Field '${field}' must be a valid date in YYYY-MM-DD format.`);
    return undefined;
  }
  // Reject impossible calendar dates such as 2026-02-31.
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== normalized
  ) {
    errors.push(`Field '${field}' must be a valid calendar date.`);
    return undefined;
  }
  return normalized;
};

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;

const parseTimeField = (
  value: unknown,
  field: "startTime" | "endTime",
  errors: string[],
  required: boolean,
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") {
    if (required) errors.push(`Field '${field}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }
  const match = TIME_PATTERN.exec(raw.trim());
  if (!match) {
    errors.push(
      `Field '${field}' must be a valid 24-hour time in HH:mm format.`,
    );
    return undefined;
  }
  return `${match[1].padStart(2, "0")}:${match[2]}`;
};

const parseFeeField = (
  value: unknown,
  errors: string[],
  required: boolean,
): number | undefined => {
  if (value === undefined || value === "") {
    if (required) errors.push("Field 'consultationFeeBDT' is required.");
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push("Field 'consultationFeeBDT' must be a number.");
    return undefined;
  }
  if (value < 0 || value > 100000) {
    errors.push("Field 'consultationFeeBDT' must be between 0 and 100000.");
    return undefined;
  }
  return value;
};

const parseEnumField = <T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  errors: string[],
  required: boolean,
  normalize: (input: string) => string = (input) => input.trim().toLowerCase(),
): T | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") {
    if (required) errors.push(`Field '${field}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }
  const normalized = normalize(raw);
  if (!allowed.includes(normalized as T)) {
    errors.push(`Field '${field}' must be one of: ${allowed.join(", ")}.`);
    return undefined;
  }
  return normalized as T;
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

const parseOptionalQueryString = (
  source: UnknownRecord,
  field: "department",
  maxLength: number,
  errors: string[],
): string | undefined => {
  const rawValue = source[field];
  if (rawValue === undefined || rawValue === "") return undefined;
  const raw = asSingle(rawValue);
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }
  const value = raw.trim();
  if (value.length === 0) {
    errors.push(`Field '${field}' must be a non-empty string.`);
    return undefined;
  }
  if (value.length > maxLength) {
    errors.push(`Field '${field}' must be at most ${maxLength} characters.`);
    return undefined;
  }
  return value;
};

const parseObjectIdField = (
  value: unknown,
  field: string,
  errors: string[],
): ObjectId | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    errors.push(`Field '${field}' must be a valid MongoDB ObjectId.`);
    return undefined;
  }
  return new ObjectId(raw);
};

/**
 * Validates a consultation slot id from the request path. Requires the
 * canonical 24-character hex form.
 */
export const parseSlotIdParam = (
  input: unknown,
): ValidationResult<ObjectId> => {
  const raw = asSingle(input);
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return {
      ok: false,
      errors: ["Field 'id' must be a valid MongoDB ObjectId."],
    };
  }
  return { ok: true, data: new ObjectId(raw) };
};

export const parseSlotCreatePayload = (
  input: unknown,
): ValidationResult<SlotCreatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, CREATE_ALLOWED_FIELDS, errors);

  const date = parseDateField(input.date, "date", errors, true);
  const startTime = parseTimeField(input.startTime, "startTime", errors, true);
  const endTime = parseTimeField(input.endTime, "endTime", errors, true);
  const consultationFeeBDT = parseFeeField(
    input.consultationFeeBDT,
    errors,
    true,
  );
  const mode = parseEnumField(
    input.mode,
    "mode",
    SLOT_MODES,
    errors,
    true,
    (value) => value.trim().toLowerCase().replace(/[\s_]+/g, "-"),
  );
  const status =
    input.status === undefined
      ? undefined
      : parseEnumField(
          input.status,
          "status",
          CLIENT_SLOT_STATUSES,
          errors,
          false,
        );

  if (startTime && endTime && startTime >= endTime) {
    errors.push("Field 'endTime' must be after 'startTime'.");
  }

  if (
    errors.length > 0 ||
    !date ||
    !startTime ||
    !endTime ||
    consultationFeeBDT === undefined ||
    !mode
  ) {
    return { ok: false, errors };
  }

  const data: SlotCreatePayload = {
    date,
    startTime,
    endTime,
    consultationFeeBDT,
    mode,
  };
  if (status) data.status = status;

  return { ok: true, data };
};

export const parseSlotUpdatePayload = (
  input: unknown,
): ValidationResult<SlotUpdatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, UPDATE_ALLOWED_FIELDS, errors);

  const data: SlotUpdatePayload = {};

  if (input.date !== undefined) {
    const value = parseDateField(input.date, "date", errors, false);
    if (value) data.date = value;
  }
  if (input.startTime !== undefined) {
    const value = parseTimeField(input.startTime, "startTime", errors, false);
    if (value) data.startTime = value;
  }
  if (input.endTime !== undefined) {
    const value = parseTimeField(input.endTime, "endTime", errors, false);
    if (value) data.endTime = value;
  }
  if (input.consultationFeeBDT !== undefined) {
    const value = parseFeeField(input.consultationFeeBDT, errors, false);
    if (value !== undefined) data.consultationFeeBDT = value;
  }
  if (input.mode !== undefined) {
    const value = parseEnumField(
      input.mode,
      "mode",
      SLOT_MODES,
      errors,
      false,
      (raw) => raw.trim().toLowerCase().replace(/[\s_]+/g, "-"),
    );
    if (value) data.mode = value;
  }
  if (input.status !== undefined) {
    const value = parseEnumField(
      input.status,
      "status",
      CLIENT_SLOT_STATUSES,
      errors,
      false,
    );
    if (value) data.status = value;
  }

  if (
    data.startTime !== undefined &&
    data.endTime !== undefined &&
    data.startTime >= data.endTime
  ) {
    errors.push("Field 'endTime' must be after 'startTime'.");
  }

  if (Object.keys(data).length === 0) {
    errors.push("At least one valid field must be provided for update.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data };
};

export const parseMySlotListQuery = (
  input: unknown,
): ValidationResult<SlotListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, MY_SLOT_LIST_ALLOWED_FIELDS, errors);

  const page = parsePositiveInt(
    source.page,
    "page",
    mySlotListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    mySlotListQuerySchema.defaults.limit,
    mySlotListQuerySchema.maxLimit,
    errors,
  );
  const date = parseDateField(source.date, "date", errors, false);
  const mode = parseEnumField(
    source.mode,
    "mode",
    SLOT_MODES,
    errors,
    false,
    (value) => value.trim().toLowerCase().replace(/[\s_]+/g, "-"),
  );
  const status = parseEnumField(
    source.status,
    "status",
    SLOT_STATUSES,
    errors,
    false,
  );

  if (errors.length > 0) return { ok: false, errors };

  const data: SlotListQuery = { page, limit };
  if (date) data.date = date;
  if (mode) data.mode = mode;
  if (status) data.status = status;
  return { ok: true, data };
};

export const parseAvailableSlotListQuery = (
  input: unknown,
): ValidationResult<AvailableSlotListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, AVAILABLE_SLOT_LIST_ALLOWED_FIELDS, errors);

  const page = parsePositiveInt(
    source.page,
    "page",
    availableSlotListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    availableSlotListQuerySchema.defaults.limit,
    availableSlotListQuerySchema.maxLimit,
    errors,
  );
  const doctorId = parseObjectIdField(source.doctorId, "doctorId", errors);
  const date = parseDateField(source.date, "date", errors, false);
  const mode = parseEnumField(
    source.mode,
    "mode",
    SLOT_MODES,
    errors,
    false,
    (value) => value.trim().toLowerCase().replace(/[\s_]+/g, "-"),
  );
  const department = parseOptionalQueryString(
    source,
    "department",
    120,
    errors,
  );

  if (errors.length > 0) return { ok: false, errors };

  const data: AvailableSlotListQuery = { page, limit };
  if (doctorId) data.doctorId = doctorId;
  if (date) data.date = date;
  if (mode) data.mode = mode;
  if (department) data.department = department;
  return { ok: true, data };
};
