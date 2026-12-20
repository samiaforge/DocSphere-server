import { ObjectId } from "mongodb";
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
} from "./appointment.interface.ts";

export type AppointmentValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface AppointmentCreatePayload {
  slotId: ObjectId;
  notes?: string;
}

export interface AppointmentListQuery {
  page: number;
  limit: number;
  status?: AppointmentStatus;
  date?: string;
  search?: string;
}

export type OperatorAppointmentStatus = Extract<
  AppointmentStatus,
  "confirmed" | "in-progress" | "completed"
>;

export interface AppointmentStatusPayload {
  status: OperatorAppointmentStatus;
}

export const OPERATOR_UPDATABLE_STATUSES = [
  "confirmed",
  "in-progress",
  "completed",
] as const;

export const appointmentCreateSchema = {
  allowedFields: ["slotId", "notes"] as const,
  requiredFields: ["slotId"] as const,
  maxNotesLength: 1000,
} as const;

export const appointmentStatusSchema = {
  allowedFields: ["status"] as const,
  allowedStatuses: OPERATOR_UPDATABLE_STATUSES,
} as const;

export const appointmentListQuerySchema = {
  allowedFields: ["page", "limit", "status", "date", "search"] as const,
  defaults: { page: 1, limit: 10 },
  maxLimit: 50,
  maxSearchLength: 120,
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
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }
  const normalized = raw.trim();
  if (!DATE_PATTERN.test(normalized)) {
    errors.push(`Field '${field}' must be a valid date in YYYY-MM-DD format.`);
    return undefined;
  }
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
 * Validates an appointment id from the request path. Requires the canonical
 * 24-character hex ObjectId form.
 */
export const parseAppointmentIdParam = (
  input: unknown,
): AppointmentValidationResult<ObjectId> => {
  const raw = asSingle(input);
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return {
      ok: false,
      errors: ["Field 'id' must be a valid MongoDB ObjectId."],
    };
  }
  return { ok: true, data: new ObjectId(raw) };
};

export const parseAppointmentCreatePayload = (
  input: unknown,
): AppointmentValidationResult<AppointmentCreatePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, appointmentCreateSchema.allowedFields, errors);

  let slotId: ObjectId | undefined;
  if (input.slotId === undefined) {
    errors.push("Field 'slotId' is required.");
  } else if (
    typeof input.slotId !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(input.slotId)
  ) {
    errors.push("Field 'slotId' must be a valid MongoDB ObjectId.");
  } else {
    slotId = new ObjectId(input.slotId);
  }

  let notes: string | undefined;
  if (input.notes !== undefined) {
    if (typeof input.notes !== "string") {
      errors.push("Field 'notes' must be a string.");
    } else {
      const trimmed = input.notes.trim();
      if (trimmed.length > appointmentCreateSchema.maxNotesLength) {
        errors.push(
          `Field 'notes' must be at most ${appointmentCreateSchema.maxNotesLength} characters.`,
        );
      } else if (trimmed.length > 0) {
        notes = trimmed;
      }
    }
  }

  if (errors.length > 0 || !slotId) {
    return { ok: false, errors };
  }

  const data: AppointmentCreatePayload = { slotId };
  if (notes) data.notes = notes;
  return { ok: true, data };
};

export const parseAppointmentListQuery = (
  input: unknown,
): AppointmentValidationResult<AppointmentListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, appointmentListQuerySchema.allowedFields, errors);

  const page = parsePositiveInt(
    source.page,
    "page",
    appointmentListQuerySchema.defaults.page,
    10000,
    errors,
  );
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    appointmentListQuerySchema.defaults.limit,
    appointmentListQuerySchema.maxLimit,
    errors,
  );
  const date = parseDateField(source.date, "date", errors);

  let search: string | undefined;
  if (source.search !== undefined && source.search !== "") {
    const raw = asSingle(source.search);
    if (typeof raw !== "string") {
      errors.push("Field 'search' must be a string.");
    } else {
      const trimmed = raw.trim();
      if (trimmed.length > appointmentListQuerySchema.maxSearchLength) {
        errors.push(
          `Field 'search' must be at most ${appointmentListQuerySchema.maxSearchLength} characters.`,
        );
      } else if (trimmed.length > 0) {
        search = trimmed;
      }
    }
  }

  let status: AppointmentStatus | undefined;
  if (source.status !== undefined && source.status !== "") {
    const raw = asSingle(source.status);
    if (
      typeof raw !== "string" ||
      !APPOINTMENT_STATUSES.includes(raw.trim() as AppointmentStatus)
    ) {
      errors.push(
        `Field 'status' must be one of: ${APPOINTMENT_STATUSES.join(", ")}.`,
      );
    } else {
      status = raw.trim() as AppointmentStatus;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const data: AppointmentListQuery = { page, limit };
  if (status) data.status = status;
  if (date) data.date = date;
  if (search) data.search = search;
  return { ok: true, data };
};

export const parseAppointmentStatusPayload = (
  input: unknown,
): AppointmentValidationResult<AppointmentStatusPayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, appointmentStatusSchema.allowedFields, errors);

  let status: OperatorAppointmentStatus | undefined;
  if (input.status === undefined) {
    errors.push("Field 'status' is required.");
  } else if (
    typeof input.status !== "string" ||
    !OPERATOR_UPDATABLE_STATUSES.includes(
      input.status.trim() as OperatorAppointmentStatus,
    )
  ) {
    errors.push(
      `Field 'status' must be one of: ${OPERATOR_UPDATABLE_STATUSES.join(", ")}.`,
    );
  } else {
    status = input.status.trim() as OperatorAppointmentStatus;
  }

  if (errors.length > 0 || !status) {
    return { ok: false, errors };
  }

  return { ok: true, data: { status } };
};
