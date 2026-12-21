import { ObjectId } from "mongodb";

export type SavedSpecialistValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

const asSingle = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value;

/**
 * Validates a doctor id from the request path. Requires the canonical
 * 24-character hex ObjectId form.
 */
export const parseDoctorIdParam = (
  input: unknown,
): SavedSpecialistValidationResult<ObjectId> => {
  const raw = asSingle(input);
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) {
    return {
      ok: false,
      errors: ["Field 'doctorId' must be a valid MongoDB ObjectId."],
    };
  }
  return { ok: true, data: new ObjectId(raw) };
};
