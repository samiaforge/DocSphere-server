import { ObjectId } from "mongodb";
import {
  PAYMENT_STATUSES,
  type PaymentStatus,
} from "./payment.interface.ts";

export type PaymentValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export interface PaymentListQuery {
  page: number;
  limit: number;
  status?: PaymentStatus;
  transactionId?: string;
}

export interface PaymentInitPayload {
  /** Reference to the appointment being paid for. */
  appointmentId: ObjectId;
}

export interface PaymentCallbackPayload {
  /** SSLCommerz `tran_id`, matching `Payment.transactionId`. */
  transactionId: string;
  /** SSLCommerz `val_id`, used for server-side validation on `/success`. */
  providerValidationId?: string;
  /** SSLCommerz `bank_tran_id`, returned after a completed transaction. */
  providerTransactionId?: string;
}

export const paymentListQuerySchema = {
  allowedFields: ["page", "limit", "status", "transactionId"] as const,
  defaults: { page: 1, limit: 10 },
  maxLimit: 50,
  maxTransactionIdLength: 100,
} as const;

export const paymentInitSchema = {
  allowedFields: ["appointmentId"] as const,
  requiredFields: ["appointmentId"] as const,
} as const;

export const paymentCallbackSchema = {
  allowedFields: ["tran_id", "val_id", "bank_tran_id"] as const,
  requiredFields: ["tran_id"] as const,
  maxFieldLength: 120,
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

const isValidObjectId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);

/** Validates a payment id from the request path. */
export const parsePaymentIdParam = (
  input: unknown,
): PaymentValidationResult<ObjectId> => {
  const raw = asSingle(input);
  if (!isValidObjectId(raw)) {
    return {
      ok: false,
      errors: ["Field 'id' must be a valid MongoDB ObjectId."],
    };
  }
  return { ok: true, data: new ObjectId(raw) };
};

export const parsePaymentListQuery = (
  input: unknown,
): PaymentValidationResult<PaymentListQuery> => {
  const errors: string[] = [];
  const source: UnknownRecord = isRecord(input) ? input : {};
  hasOnlyAllowedFields(source, paymentListQuerySchema.allowedFields, errors);

  const page = parsePositiveInt(source.page, "page", paymentListQuerySchema.defaults.page, 10000, errors);
  const limit = parsePositiveInt(
    source.limit,
    "limit",
    paymentListQuerySchema.defaults.limit,
    paymentListQuerySchema.maxLimit,
    errors,
  );

  let status: PaymentStatus | undefined;
  if (source.status !== undefined && source.status !== "") {
    const raw = asSingle(source.status);
    if (
      typeof raw !== "string" ||
      !PAYMENT_STATUSES.includes(raw.trim() as PaymentStatus)
    ) {
      errors.push(`Field 'status' must be one of: ${PAYMENT_STATUSES.join(", ")}.`);
    } else {
      status = raw.trim() as PaymentStatus;
    }
  }

  let transactionId: string | undefined;
  if (source.transactionId !== undefined && source.transactionId !== "") {
    const raw = asSingle(source.transactionId);
    if (typeof raw !== "string") {
      errors.push("Field 'transactionId' must be a string.");
    } else {
      const trimmed = raw.trim();
      if (trimmed.length === 0 || trimmed.length > paymentListQuerySchema.maxTransactionIdLength) {
        errors.push(
          `Field 'transactionId' must be between 1 and ${paymentListQuerySchema.maxTransactionIdLength} characters.`,
        );
      } else {
        transactionId = trimmed;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const data: PaymentListQuery = { page, limit };
  if (status) data.status = status;
  if (transactionId) data.transactionId = transactionId;
  return { ok: true, data };
};

/**
 * Validates checkout initiation input. Only the appointment id is accepted;
 * amount, patient identity, provider and status are always derived server-side.
 */
export const parsePaymentInitPayload = (
  input: unknown,
): PaymentValidationResult<PaymentInitPayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  hasOnlyAllowedFields(input, paymentInitSchema.allowedFields, errors);

  if (input.appointmentId === undefined || input.appointmentId === null || input.appointmentId === "") {
    errors.push("Field 'appointmentId' is required.");
  } else if (!isValidObjectId(asSingle(input.appointmentId))) {
    errors.push("Field 'appointmentId' must be a valid MongoDB ObjectId.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: { appointmentId: new ObjectId(String(asSingle(input.appointmentId))) },
  };
};

/** Validates the SSLCommerz callback fields used by `/success`, `/fail` and `/cancel`. */
export const parsePaymentCallbackPayload = (
  input: unknown,
): PaymentValidationResult<PaymentCallbackPayload> => {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ["Request body must be a JSON object."] };
  }

  // SSLCommerz posts many extra fields; ignore unknown keys and read only required ones.

  const parseOptionalField = (value: unknown, field: string): string | undefined => {
    if (value === undefined || value === null || value === "") return undefined;
    const raw = asSingle(value);
    if (typeof raw !== "string") {
      errors.push(`Field '${field}' must be a string.`);
      return undefined;
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > paymentCallbackSchema.maxFieldLength) {
      errors.push(
        `Field '${field}' must be between 1 and ${paymentCallbackSchema.maxFieldLength} characters.`,
      );
      return undefined;
    }
    return trimmed;
  };

  const transactionId = parseOptionalField(input.tran_id, "tran_id");
  if (!transactionId && !errors.some((error) => error.includes("'tran_id'"))) {
    errors.push("Field 'tran_id' is required.");
  }
  const providerValidationId = parseOptionalField(input.val_id, "val_id");
  const providerTransactionId = parseOptionalField(input.bank_tran_id, "bank_tran_id");

  if (errors.length > 0 || !transactionId) return { ok: false, errors };

  const data: PaymentCallbackPayload = { transactionId };
  if (providerValidationId) data.providerValidationId = providerValidationId;
  if (providerTransactionId) data.providerTransactionId = providerTransactionId;
  return { ok: true, data };
};
