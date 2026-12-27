export type ContactValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface ContactCreatePayload {
  name: string;
  email: string;
  subject: string;
  message: string;
  phone?: string;
}

export const contactCreateSchema = {
  allowedFields: ["name", "email", "subject", "message", "phone"] as const,
  requiredFields: ["name", "email", "subject", "message"] as const,
  maxNameLength: 100,
  maxEmailLength: 254,
  maxSubjectLength: 200,
  maxMessageLength: 2000,
  maxPhoneLength: 30,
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

const normalizeWhitespace = (value: string): string =>
  value.trim().replace(/\s+/g, " ");

// Conservative email check: enough to reject obvious bad input without
// over-restricting valid addresses.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const parseRequiredString = (
  value: unknown,
  field: string,
  maxLength: number,
  errors: string[],
  normalize: (value: string) => string = (v) => v.trim(),
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === null || raw === "") {
    errors.push(`Field '${field}' is required.`);
    return undefined;
  }
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }

  const normalized = normalize(raw);
  if (normalized.length === 0) {
    errors.push(`Field '${field}' is required.`);
    return undefined;
  }
  if (normalized.length > maxLength) {
    errors.push(
      `Field '${field}' must be at most ${maxLength} characters.`,
    );
    return undefined;
  }
  return normalized;
};

const parseOptionalString = (
  value: unknown,
  field: string,
  maxLength: number,
  errors: string[],
): string | undefined => {
  const raw = asSingle(value);
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") {
    errors.push(`Field '${field}' must be a string.`);
    return undefined;
  }

  const normalized = raw.trim();
  if (normalized.length === 0) return undefined;
  if (normalized.length > maxLength) {
    errors.push(
      `Field '${field}' must be at most ${maxLength} characters.`,
    );
    return undefined;
  }
  return normalized;
};

export const parseContactCreatePayload = (
  input: unknown,
): ContactValidationResult<ContactCreatePayload> => {
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  const errors: string[] = [];
  hasOnlyAllowedFields(input, contactCreateSchema.allowedFields, errors);

  const name = parseRequiredString(
    input.name,
    "name",
    contactCreateSchema.maxNameLength,
    errors,
    normalizeWhitespace,
  );

  const emailRaw = parseRequiredString(
    input.email,
    "email",
    contactCreateSchema.maxEmailLength,
    errors,
    (value) => value.trim().toLowerCase(),
  );
  let email: string | undefined;
  if (emailRaw !== undefined) {
    if (!EMAIL_PATTERN.test(emailRaw)) {
      errors.push("Field 'email' must be a valid email address.");
    } else {
      email = emailRaw;
    }
  }

  const subject = parseRequiredString(
    input.subject,
    "subject",
    contactCreateSchema.maxSubjectLength,
    errors,
    normalizeWhitespace,
  );

  const message = parseRequiredString(
    input.message,
    "message",
    contactCreateSchema.maxMessageLength,
    errors,
    (value) => value.trim(),
  );

  const phone = parseOptionalString(
    input.phone,
    "phone",
    contactCreateSchema.maxPhoneLength,
    errors,
  );

  if (
    errors.length > 0 ||
    !name ||
    !email ||
    !subject ||
    !message
  ) {
    return { ok: false, errors };
  }

  const data: ContactCreatePayload = { name, email, subject, message };
  if (phone) data.phone = phone;

  return { ok: true, data };
};
