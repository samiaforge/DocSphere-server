import type { ObjectId } from "mongodb";

export type ConsultationValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

/** Statuses a doctor may record while consulting; `cancelled` is terminal. */
export const CONSULTATION_PROGRESS_STATUSES = [
  "pending",
  "in-progress",
  "completed",
] as const;

export type ConsultationProgressStatus =
  (typeof CONSULTATION_PROGRESS_STATUSES)[number];

export interface ConsultationSavePayload {
  appointmentStatus: ConsultationProgressStatus;
  attendanceMarked: boolean;
  diagnosis: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  advice?: string;
}

const ALLOWED_STATUSES = new Set<string>(CONSULTATION_PROGRESS_STATUSES);
const ALLOWED_FIELDS = new Set([
  "appointmentStatus",
  "attendanceMarked",
  "diagnosis",
  "medicineName",
  "dosage",
  "frequency",
  "duration",
  "advice",
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const reqStr = (value: unknown, field: string, max: number, errors: string[]): string | undefined => {
  if (typeof value !== "string") { errors.push(`Field '${field}' must be a string.`); return undefined; }
  const t = value.trim();
  if (!t) { errors.push(`Field '${field}' is required.`); return undefined; }
  if (t.length > max) { errors.push(`Field '${field}' must be at most ${max} characters.`); return undefined; }
  return t;
};
const optStr = (value: unknown, field: string, max: number, errors: string[]): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") { errors.push(`Field '${field}' must be a string.`); return undefined; }
  const t = value.trim();
  if (!t) return undefined;
  if (t.length > max) { errors.push(`Field '${field}' must be at most ${max} characters.`); return undefined; }
  return t;
};

export const parseConsultationSavePayload = (input: unknown): ConsultationValidationResult<ConsultationSavePayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["Request body must be a JSON object."] };
  for (const key of Object.keys(input)) if (!ALLOWED_FIELDS.has(key)) errors.push(`Field '${key}' is not allowed.`);

  let appointmentStatus: ConsultationProgressStatus | undefined;
  if (typeof input.appointmentStatus !== "string" || !ALLOWED_STATUSES.has(input.appointmentStatus)) {
    errors.push(`Field 'appointmentStatus' must be one of: ${CONSULTATION_PROGRESS_STATUSES.join(", ")}.`);
  } else {
    appointmentStatus = input.appointmentStatus as ConsultationProgressStatus;
  }

  if (typeof input.attendanceMarked !== "boolean") {
    errors.push("Field 'attendanceMarked' must be a boolean.");
  }

  const diagnosis = reqStr(input.diagnosis, "diagnosis", 500, errors);
  const medicineName = reqStr(input.medicineName, "medicineName", 200, errors);
  const dosage = reqStr(input.dosage, "dosage", 200, errors);
  const frequency = reqStr(input.frequency, "frequency", 200, errors);
  const duration = reqStr(input.duration, "duration", 200, errors);
  const advice = optStr(input.advice, "advice", 2000, errors);

  if (errors.length > 0 || !appointmentStatus || !diagnosis || !medicineName || !dosage || !frequency || !duration) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    data: { appointmentStatus, attendanceMarked: input.attendanceMarked as boolean, diagnosis, medicineName, dosage, frequency, duration, ...(advice ? { advice } : {}) },
  };
};

export const parseObjectIdParam = (raw: unknown, field = "id"): ConsultationValidationResult<ObjectId> => {
  // lazy import style avoided; caller validates format
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return { ok: false, errors: [`Field '${field}' must be a valid MongoDB ObjectId.`] };
  }
  // return as unknown cast handled by caller
  return { ok: true, data: raw as unknown as ObjectId };
};
