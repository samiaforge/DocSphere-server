import { ObjectId } from "mongodb";
import { isTrustedImgbbImageUrl } from "../../utils/image-url.js";
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
} from "./appointment.interface.ts";

export type AppointmentValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface AppointmentMedicalHistoryInput {
  url: string;
  fileName?: string;
  mimeType?: string;
}

export interface AppointmentCreatePayload {
  slotId: ObjectId;
  patientPhoneNumber: string;
  reasonForVisit: string;
  medicalHistory?: AppointmentMedicalHistoryInput[];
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
  "in-progress" | "completed"
>;

export interface AppointmentStatusPayload {
  status: OperatorAppointmentStatus;
}

export const OPERATOR_UPDATABLE_STATUSES = [
  "in-progress",
  "completed",
] as const;

export const appointmentCreateSchema = {
  allowedFields: [
    "slotId",
    "patientPhoneNumber",
    "reasonForVisit",
    "medicalHistory",
  ] as const,
  requiredFields: ["slotId", "patientPhoneNumber", "reasonForVisit"] as const,
  maxReasonLength: 1000,
  maxMedicalHistoryFiles: 5,
  maxFileNameLength: 200,
  allowedMedicalMimeTypes: [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
  ] as const,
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

const PHONE_ALLOWED_PATTERN = /^\+?[0-9][0-9\s()-]*$/;

const parsePatientPhoneNumber = (
  value: unknown,
  errors: string[],
): string | undefined => {
  if (value === undefined || value === null || value === "") {
    errors.push("Field 'patientPhoneNumber' is required.");
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push("Field 'patientPhoneNumber' must be a string.");
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push("Field 'patientPhoneNumber' is required.");
    return undefined;
  }

  const digits = trimmed.replace(/\D/g, "");
  if (
    trimmed.length > 20 ||
    !PHONE_ALLOWED_PATTERN.test(trimmed) ||
    digits.length < 7 ||
    digits.length > 15
  ) {
    errors.push(
      "Field 'patientPhoneNumber' must be a valid phone number containing 7 to 15 digits.",
    );
    return undefined;
  }

  return trimmed;
};

const parseReasonForVisit = (
  value: unknown,
  errors: string[],
): string | undefined => {
  if (value === undefined || value === null || value === "") {
    errors.push("Field 'reasonForVisit' is required.");
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push("Field 'reasonForVisit' must be a string.");
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push("Field 'reasonForVisit' is required.");
    return undefined;
  }
  if (trimmed.length > appointmentCreateSchema.maxReasonLength) {
    errors.push(
      `Field 'reasonForVisit' must be at most ${appointmentCreateSchema.maxReasonLength} characters.`,
    );
    return undefined;
  }

  return trimmed;
};

const parseMedicalHistory = (
  value: unknown,
  errors: string[],
): AppointmentMedicalHistoryInput[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    errors.push("Field 'medicalHistory' must be an array.");
    return undefined;
  }
  if (value.length === 0) return undefined;
  if (value.length > appointmentCreateSchema.maxMedicalHistoryFiles) {
    errors.push(
      `Field 'medicalHistory' must contain at most ${appointmentCreateSchema.maxMedicalHistoryFiles} files.`,
    );
    return undefined;
  }

  const seenUrls = new Set<string>();
  const documents: AppointmentMedicalHistoryInput[] = [];

  value.forEach((item, index) => {
    const label = `medicalHistory[${index}]`;
    let url: unknown;
    let fileName: unknown;
    let mimeType: unknown;

    if (typeof item === "string") {
      url = item;
    } else if (isRecord(item)) {
      url = item.url;
      fileName = item.fileName;
      mimeType = item.mimeType;
    } else {
      errors.push(`Field '${label}' must be an object or a URL string.`);
      return;
    }

    if (typeof url !== "string" || !isTrustedImgbbImageUrl(url.trim())) {
      errors.push(`Field '${label}.url' must be a valid uploaded file reference.`);
      return;
    }

    const normalizedUrl = url.trim();
    if (seenUrls.has(normalizedUrl)) {
      errors.push(`Field '${label}.url' is a duplicate upload.`);
      return;
    }
    seenUrls.add(normalizedUrl);

    const document: AppointmentMedicalHistoryInput = { url: normalizedUrl };

    if (fileName !== undefined) {
      if (
        typeof fileName !== "string" ||
        fileName.trim().length === 0 ||
        fileName.trim().length > appointmentCreateSchema.maxFileNameLength
      ) {
        errors.push(
          `Field '${label}.fileName' must be between 1 and ${appointmentCreateSchema.maxFileNameLength} characters.`,
        );
      } else {
        document.fileName = fileName.trim();
      }
    }

    if (mimeType !== undefined) {
      const normalizedMimeType =
        typeof mimeType === "string" ? mimeType.trim() : "";
      if (
        !appointmentCreateSchema.allowedMedicalMimeTypes.includes(
          normalizedMimeType as (typeof appointmentCreateSchema.allowedMedicalMimeTypes)[number],
        )
      ) {
        errors.push(
          `Field '${label}.mimeType' must be one of: ${appointmentCreateSchema.allowedMedicalMimeTypes.join(", ")}.`,
        );
      } else {
        document.mimeType = normalizedMimeType;
      }
    }

    documents.push(document);
  });

  return documents.length > 0 ? documents : undefined;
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

  const patientPhoneNumber = parsePatientPhoneNumber(
    input.patientPhoneNumber,
    errors,
  );
  const reasonForVisit = parseReasonForVisit(input.reasonForVisit, errors);
  const medicalHistory = parseMedicalHistory(input.medicalHistory, errors);

  if (
    errors.length > 0 ||
    !slotId ||
    !patientPhoneNumber ||
    !reasonForVisit
  ) {
    return { ok: false, errors };
  }

  const data: AppointmentCreatePayload = {
    slotId,
    patientPhoneNumber,
    reasonForVisit,
  };
  if (medicalHistory) data.medicalHistory = medicalHistory;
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
