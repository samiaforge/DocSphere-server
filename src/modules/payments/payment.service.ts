import { randomUUID } from "node:crypto";
import { Long, ObjectId, type Db, type Filter, type WithId } from "mongodb";
import {
  SSLCommerzPayment,
  type SSLCommerzInitData,
} from "./sslcommerz.ts";
import type { AuthenticatedUser } from "../../types/auth.js";
import { getBetterAuthUserCollection } from "../admin/admin.model.js";
import type { Appointment } from "../appointments/appointment.interface.ts";
import { getAppointmentCollection } from "../appointments/appointment.model.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type {
  Payment,
  PaymentInitiationResult,
  PaymentView,
} from "./payment.interface.ts";
import { getPaymentCollection } from "./payment.model.ts";
import type { PaymentListQuery } from "./payment.validation.ts";

export type PaymentServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR"
  | "BAD_GATEWAY";

export class PaymentServiceError extends Error {
  statusCode: number;
  code: PaymentServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: PaymentServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "PaymentServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface PaymentListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaymentListResult {
  data: PaymentView[];
  meta: PaymentListMeta;
}

export interface PaymentCallbackResult {
  payment: PaymentView;
  appointmentId: ObjectId;
  outcome: "success" | "fail" | "cancel";
  alreadyProcessed: boolean;
}

type PaymentFailureStatus = "failed" | "cancelled";

const FRONTEND_BASE_URL_FALLBACK = "http://localhost:3000";

const buildMeta = (
  page: number,
  limit: number,
  total: number,
): PaymentListMeta => {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  };
};

const toObjectId = (
  value: string | ObjectId,
  fieldName: string,
): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    return new ObjectId(value);
  }
  throw new PaymentServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

const toAmountMinorNumber = (value: unknown, fieldName: string): number => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);

  if (value && typeof value === "object") {
    const maybeLong = value as {
      toNumber?: () => number;
      toString?: () => string;
    };
    if (typeof maybeLong.toNumber === "function") {
      const n = maybeLong.toNumber();
      if (Number.isFinite(n)) return n;
    }
    if (typeof maybeLong.toString === "function") {
      const n = Number(maybeLong.toString());
      if (Number.isFinite(n)) return n;
    }
  }

  throw new PaymentServiceError(
    500,
    "INTERNAL_ERROR",
    `Invalid ${fieldName} stored for payment.`,
  );
};

const toPaymentView = (payment: WithId<Payment>): PaymentView => {
  const { amount, ...rest } = payment;
  return {
    ...rest,
    amountBDT: toAmountMinorNumber(amount.amountMinor, "amount") / 100,
    receivedAt: payment.receivedAt ?? null,
  };
};

const assertPaymentReader = (actor: AuthenticatedUser): void => {
  if (actor.role !== "user" && actor.role !== "admin") {
    throw new PaymentServiceError(
      403,
      "FORBIDDEN",
      "Only patients and administrators can view payments.",
    );
  }
};

export const listPayments = async (
  db: Db,
  actor: AuthenticatedUser,
  query: PaymentListQuery,
): Promise<PaymentListResult> => {
  assertPaymentReader(actor);

  const filter: Filter<Payment> = {};
  if (actor.role === "user") {
    filter.patientUserId = toObjectId(actor.id, "authenticated user id");
  }
  if (query.status) filter.status = query.status;
  if (query.transactionId) filter.transactionId = query.transactionId;

  const skip = (query.page - 1) * query.limit;
  const collection = getPaymentCollection(db);

  const [total, payments] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    data: payments.map(toPaymentView),
    meta: buildMeta(query.page, query.limit, total),
  };
};

export const getPaymentById = async (
  db: Db,
  actor: AuthenticatedUser,
  paymentId: ObjectId,
): Promise<PaymentView> => {
  assertPaymentReader(actor);

  const payment = await getPaymentCollection(db).findOne({ _id: paymentId });
  if (!payment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment not found.");
  }

  if (
    actor.role === "user" &&
    payment.patientUserId.toString() !== actor.id
  ) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment not found.");
  }

  return toPaymentView(payment);
};

const toNonEmptyString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const getSslCommerzConfig = (): {
  storeId: string;
  storePassword: string;
  isLive: boolean;
} => {
  const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = process.env.SSLCOMMERZ_STORE_PASS?.trim();
  if (!storeId || !storePassword) {
    throw new PaymentServiceError(
      500,
      "INTERNAL_ERROR",
      "SSLCommerz credentials are not configured.",
    );
  }
  return {
    storeId,
    storePassword,
    isLive: process.env.SSLCOMMERZ_STORE_IS_LIVE?.trim() === "true",
  };
};

const getCallbackBaseUrl = (): string => {
  const explicit =
    process.env.PAYMENT_CALLBACK_BASE_URL?.trim() ||
    process.env.BACKEND_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const port = process.env.PORT?.trim() || "5000";
  return `http://localhost:${port}`;
};

const getFrontendBaseUrl = (): string => {
  const explicit = process.env.FRONTEND_URL?.trim() || process.env.CLIENT_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return FRONTEND_BASE_URL_FALLBACK;
};

export const getPaymentResultRedirectUrl = (args: {
  outcome: "success" | "fail" | "cancel";
  appointmentId?: string | null;
  reason?: string | null;
}): string => {
  const base = getFrontendBaseUrl();
  const url = new URL(`${base}/payment/result`);
  url.searchParams.set("status", args.outcome);
  if (args.appointmentId) url.searchParams.set("appointmentId", args.appointmentId);
  if (args.reason) url.searchParams.set("reason", args.reason);
  return url.toString();
};

const buildSslCommerzInitData = async (
  db: Db,
  appointment: WithId<Appointment>,
  payment: WithId<Payment>,
): Promise<SSLCommerzInitData> => {
  const amountBDT = toAmountMinorNumber(payment.amount.amountMinor, "amount") / 100;
  if (!Number.isFinite(amountBDT) || amountBDT <= 0) {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Consultation amount is invalid for payment.",
    );
  }

  const user = await getBetterAuthUserCollection(db).findOne(
    {
      _id: { $in: [payment.patientUserId, payment.patientUserId.toHexString()] },
    },
    { projection: { name: 1, email: 1 } },
  );
  const doctor = await getDoctorProfileCollection(db).findOne(
    { _id: appointment.doctorId },
    { projection: { specialtyTitle: 1, department: 1 } },
  );

  const cusName = toNonEmptyString(user?.name) ?? "DocSphere Patient";
  const cusEmail = toNonEmptyString(user?.email) ?? "patient@docsphere.com";
  const cusPhone = toNonEmptyString(appointment.patientPhoneNumber);
  if (!cusPhone) {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Patient phone number is required to initialize payment.",
    );
  }
  const cusAdd1 =
    toNonEmptyString(appointment.clinicAffiliation) ?? "Dhaka";
  const modeLabel = appointment.mode === "online" ? "Online" : "In-Person";
  const specialty =
    toNonEmptyString(doctor?.specialtyTitle) ??
    toNonEmptyString(doctor?.department) ??
    "Specialist";
  const baseUrl = getCallbackBaseUrl();

  return {
    total_amount: amountBDT.toFixed(2),
    currency: payment.amount.currency,
    tran_id: payment.transactionId,
    success_url: `${baseUrl}/api/payments/success`,
    fail_url: `${baseUrl}/api/payments/fail`,
    cancel_url: `${baseUrl}/api/payments/cancel`,
    ipn_url: `${baseUrl}/api/payments/ipn`,
    shipping_method: "NO",
    product_name: `DocSphere ${modeLabel} Consultation - ${specialty}`,
    product_category: "Healthcare Consultation",
    product_profile: "general",
    cus_name: cusName,
    cus_email: cusEmail,
    cus_add1: cusAdd1,
    cus_add2: "N/A",
    cus_city: "Dhaka",
    cus_state: "Dhaka",
    cus_postcode: "1000",
    cus_country: "Bangladesh",
    cus_phone: cusPhone,
    cus_fax: cusPhone,
    ship_name: cusName,
    ship_add1: cusAdd1,
    ship_add2: "N/A",
    ship_city: "Dhaka",
    ship_state: "Dhaka",
    ship_postcode: "1000",
    ship_country: "Bangladesh",
  };
};

const resolveUnpaidAppointmentPayment = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<{
  appointment: WithId<Appointment>;
  payment: WithId<Payment>;
}> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  const appointment = await getAppointmentCollection(db).findOne({
    _id: appointmentId,
  });
  if (!appointment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Appointment not found.");
  }

  if (appointment.patientUserId.toString() !== patientUserId.toString()) {
    throw new PaymentServiceError(
      403,
      "FORBIDDEN",
      "You can only pay for your own appointments.",
    );
  }

  const appointmentPaymentStatus = appointment.paymentStatus ?? "unpaid";
  if (appointmentPaymentStatus === "paid") {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Appointment is already paid.",
    );
  }
  if (appointmentPaymentStatus === "refunded") {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Refunded appointments cannot be paid again.",
    );
  }
  if (
    appointment.status === "cancelled" ||
    appointment.status === "completed"
  ) {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Only active appointments can be paid.",
    );
  }

  const payments = getPaymentCollection(db);

  const existingAttempt = await payments.findOne(
    { bookingId: appointmentId, status: "unpaid" },
    { sort: { createdAt: -1 } },
  );
  if (existingAttempt) return { appointment, payment: existingAttempt };

  const now = new Date();
  const doc: Omit<Payment, "_id"> = {
    transactionId: `DSP-${randomUUID()}`,
    bookingId: appointmentId,
    patientUserId,
    provider: "SSLCOMMERZ",
    providerTransactionId: null,
    providerValidationId: null,
    status: "unpaid",
    amount: {
      amountMinor: Long.fromNumber(
        Math.round(appointment.consultationFeeBDT * 100),
      ),
      currency: "BDT",
    },
    gatewaySessionKey: null,
    gatewayPageUrl: null,
    gatewayStatus: null,
    gatewayInitializedAt: null,
    receivedAt: null,
    timestamp: now,
    createdAt: now,
    updatedAt: now,
  };

  const result = await payments.insertOne(doc as Payment);
  return {
    appointment,
    payment: { _id: result.insertedId, ...doc },
  };
};

export const createPaymentAttempt = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PaymentView> => {
  const { payment } = await resolveUnpaidAppointmentPayment(
    db,
    authenticatedUserId,
    appointmentId,
  );
  return toPaymentView(payment);
};

export const initializePaymentSession = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PaymentInitiationResult> => {
  const { appointment, payment } = await resolveUnpaidAppointmentPayment(
    db,
    authenticatedUserId,
    appointmentId,
  );

  if (payment.gatewayPageUrl) {
    return {
      payment: toPaymentView(payment),
      gateway: {
        provider: payment.provider,
        initialized: true,
        sessionKey: payment.gatewaySessionKey ?? null,
        gatewayPageUrl: payment.gatewayPageUrl,
      },
    };
  }

  const { storeId, storePassword, isLive } = getSslCommerzConfig();
  const data = await buildSslCommerzInitData(db, appointment, payment);
  const sslcz = new SSLCommerzPayment(storeId, storePassword, isLive);

  let apiResponse;
  try {
    apiResponse = await sslcz.init(data);
  } catch {
    throw new PaymentServiceError(
      502,
      "BAD_GATEWAY",
      "Payment gateway session could not be initialized.",
    );
  }

  const gatewayPageUrl =
    typeof apiResponse.GatewayPageURL === "string"
      ? apiResponse.GatewayPageURL.trim()
      : "";
  const gatewayStatus =
    typeof apiResponse.status === "string" ? apiResponse.status : null;
  const failedReason =
    typeof apiResponse.failedreason === "string"
      ? apiResponse.failedreason.trim()
      : "";

  if (
    !gatewayPageUrl ||
    (gatewayStatus && gatewayStatus.toUpperCase() !== "SUCCESS")
  ) {
    throw new PaymentServiceError(
      502,
      "BAD_GATEWAY",
      failedReason
        ? `Payment gateway initialization failed: ${failedReason}`
        : "Payment gateway did not return a hosted payment URL.",
    );
  }

  const sessionKey =
    typeof apiResponse.sessionkey === "string" ? apiResponse.sessionkey : null;
  const now = new Date();
  const updated = await getPaymentCollection(db).findOneAndUpdate(
    { _id: payment._id, status: "unpaid" },
    {
      $set: {
        gatewaySessionKey: sessionKey,
        gatewayPageUrl,
        gatewayStatus,
        gatewayInitializedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      "Payment state changed during gateway initialization. Please try again.",
    );
  }

  return {
    payment: toPaymentView(updated),
    gateway: {
      provider: updated.provider,
      initialized: true,
      sessionKey,
      gatewayPageUrl,
    },
  };
};

const getValidationField = (
  validation: unknown,
  key: string,
): string | undefined => {
  if (!validation || typeof validation !== "object") return undefined;
  const value = (validation as Record<string, unknown>)[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const normalizeGatewayAmount = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const amountsMatch = (expectedBDT: number, actual: unknown): boolean => {
  const actualNumber = normalizeGatewayAmount(actual);
  if (actualNumber === null) return false;
  return Math.abs(expectedBDT - actualNumber) < 0.01;
};

const isVerifiedValidation = (validation: unknown): boolean => {
  const status = getValidationField(validation, "status")?.toUpperCase();
  return status === "VALID" || status === "VALIDATED";
};

const buildCallbackResult = (
  payment: WithId<Payment>,
  outcome: "success" | "fail" | "cancel",
  alreadyProcessed: boolean,
): PaymentCallbackResult => ({
  payment: toPaymentView(payment),
  appointmentId: payment.bookingId,
  outcome,
  alreadyProcessed,
});

const markAppointmentPaid = async (
  db: Db,
  payment: WithId<Payment>,
): Promise<void> => {
  const now = new Date();
  await getAppointmentCollection(db).updateOne(
    {
      _id: payment.bookingId,
      patientUserId: payment.patientUserId,
      status: { $nin: ["cancelled", "completed"] },
      $or: [
        { paymentStatus: "unpaid" },
        { paymentStatus: { $exists: false } },
        { paymentStatus: "paid" }, // idempotent replay
      ],
    },
    {
      $set: { paymentStatus: "paid", updatedAt: now },
    },
  );
  // If appointment is not eligible (e.g. cancelled/completed), keep verified payment paid; no refund handled here.
};

const markPaymentPaid = async (
  db: Db,
  payment: WithId<Payment>,
  args: {
    providerTransactionId?: string;
    providerValidationId?: string;
    gatewayStatus?: string;
  },
): Promise<WithId<Payment>> => {
  const now = new Date();
  const updated = await getPaymentCollection(db).findOneAndUpdate(
    { _id: payment._id, status: "unpaid" },
    {
      $set: {
        status: "paid",
        providerTransactionId: args.providerTransactionId ?? payment.providerTransactionId ?? null,
        providerValidationId: args.providerValidationId ?? payment.providerValidationId ?? null,
        gatewayStatus: args.gatewayStatus ?? "VALID",
        receivedAt: now,
        timestamp: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );

  if (updated) return updated;

  const current = await getPaymentCollection(db).findOne({ _id: payment._id });
  if (!current) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment record not found.");
  }
  return current;
};

const markPaymentFailedOrCancelled = async (
  db: Db,
  payment: WithId<Payment>,
  nextStatus: PaymentFailureStatus,
  args: {
    providerTransactionId?: string;
    providerValidationId?: string;
    gatewayStatus?: string;
  },
): Promise<WithId<Payment>> => {
  const now = new Date();
  const updated = await getPaymentCollection(db).findOneAndUpdate(
    { _id: payment._id, status: "unpaid" },
    {
      $set: {
        status: nextStatus,
        providerTransactionId: args.providerTransactionId ?? payment.providerTransactionId ?? null,
        providerValidationId: args.providerValidationId ?? payment.providerValidationId ?? null,
        gatewayStatus: args.gatewayStatus ?? nextStatus.toUpperCase(),
        timestamp: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );

  if (updated) return updated;

  const current = await getPaymentCollection(db).findOne({ _id: payment._id });
  if (!current) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment record not found.");
  }
  return current;
};

/**
 * Success callback: validates the transaction with SSLCommerz Order Validation API,
 * verifies it matches the local payment/appointment, then marks payment+appointment paid.
 * Idempotent: a valid replay for an already-paid matching record is treated as success.
 */
export const handlePaymentSuccessCallback = async (
  db: Db,
  payload: { transactionId: string; providerValidationId?: string; providerTransactionId?: string },
): Promise<PaymentCallbackResult> => {
  const payment = await getPaymentCollection(db).findOne({ transactionId: payload.transactionId });
  if (!payment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment record not found for transaction.");
  }

  // Never overwrite a terminal/paid record. A replay for an already-paid record is safe/idempotent.
  if (payment.status === "paid") {
    await markAppointmentPaid(db, payment); // idempotent alignment, never downgrades
    const current = await getPaymentCollection(db).findOne({ _id: payment._id });
    return buildCallbackResult(current ?? payment, "success", true);
  }
  if (payment.status !== "unpaid") {
    throw new PaymentServiceError(
      409,
      "CONFLICT",
      `Payment is already marked as ${payment.status}.`,
    );
  }

  const providerValidationId = payload.providerValidationId;
  if (!providerValidationId) {
    throw new PaymentServiceError(
      400,
      "VALIDATION_ERROR",
      "Missing SSLCommerz validation id (val_id) for success callback.",
    );
  }

  const { storeId, storePassword, isLive } = getSslCommerzConfig();
  const sslcz = new SSLCommerzPayment(storeId, storePassword, isLive);

  let validation: unknown;
  try {
    validation = await sslcz.validate({ val_id: providerValidationId });
  } catch {
    throw new PaymentServiceError(
      502,
      "BAD_GATEWAY",
      "Could not validate payment with SSLCommerz.",
    );
  }

  if (!isVerifiedValidation(validation)) {
    throw new PaymentServiceError(
      400,
      "VALIDATION_ERROR",
      "SSLCommerz validation did not confirm a valid payment.",
      { status: getValidationField(validation, "status") ?? null },
    );
  }

  const validatedTranId = getValidationField(validation, "tran_id");
  if (!validatedTranId || validatedTranId !== payment.transactionId) {
    throw new PaymentServiceError(400, "VALIDATION_ERROR", "Transaction id mismatch.");
  }

  const validationCurrency = getValidationField(validation, "currency");
  if (validationCurrency && validationCurrency.toUpperCase() !== payment.amount.currency) {
    throw new PaymentServiceError(400, "VALIDATION_ERROR", "Currency mismatch.");
  }

  const expectedAmountBDT = toAmountMinorNumber(payment.amount.amountMinor, "amount") / 100;
  const validatedAmount = (validation as Record<string, unknown>)?.amount;
  if (!amountsMatch(expectedAmountBDT, validatedAmount)) {
    throw new PaymentServiceError(400, "VALIDATION_ERROR", "Amount mismatch.");
  }

  const appointment = await getAppointmentCollection(db).findOne({ _id: payment.bookingId });
  if (!appointment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Appointment for payment not found.");
  }
  if (appointment.patientUserId.toString() !== payment.patientUserId.toString()) {
    throw new PaymentServiceError(400, "VALIDATION_ERROR", "Payment does not belong to the appointment owner.");
  }
  if (!amountsMatch(expectedAmountBDT, appointment.consultationFeeBDT)) {
    throw new PaymentServiceError(400, "VALIDATION_ERROR", "Appointment amount mismatch.");
  }

  const providerTransactionId =
    getValidationField(validation, "bank_tran_id") ?? payload.providerTransactionId;
  const gatewayStatus = getValidationField(validation, "status") ?? "VALID";

  // Mark payment paid only after successful validation + DB/appointment match.
  // Atomic guard: only transitions unpaid -> paid.
  const paidPayment = await markPaymentPaid(db, payment, {
    providerTransactionId,
    providerValidationId,
    gatewayStatus,
  });

  if (paidPayment.status === "paid") {
    // Align appointment only when eligible (active/unpaid). Never downgrade a paid record.
    await markAppointmentPaid(db, paidPayment);
    const fresh = await getPaymentCollection(db).findOne({ _id: paidPayment._id });
    return buildCallbackResult(fresh ?? paidPayment, "success", false);
  }

  if (paidPayment.status === "unpaid") {
    throw new PaymentServiceError(409, "CONFLICT", "Payment state changed during verification.");
  }

  // Another callback already moved it to a terminal non-paid state; never overwrite.
  throw new PaymentServiceError(
    409,
    "CONFLICT",
    `Payment is already marked as ${paidPayment.status}.`,
  );
};

export const handlePaymentFailCallback = async (
  db: Db,
  payload: { transactionId: string; providerValidationId?: string; providerTransactionId?: string },
): Promise<PaymentCallbackResult> => {
  const payment = await getPaymentCollection(db).findOne({ transactionId: payload.transactionId });
  if (!payment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment record not found for transaction.");
  }

  if (payment.status === "paid") {
    // Never overwrite a paid record.
    return buildCallbackResult(payment, "fail", true);
  }
  if (payment.status === "failed" || payment.status === "cancelled" || payment.status === "refunded") {
    return buildCallbackResult(payment, "fail", true);
  }

  const updated = await markPaymentFailedOrCancelled(db, payment, "failed", {
    providerTransactionId: payload.providerTransactionId,
    providerValidationId: payload.providerValidationId,
    gatewayStatus: "FAILED",
  });
  return buildCallbackResult(updated, "fail", updated.status !== "failed");
};

export const handlePaymentCancelCallback = async (
  db: Db,
  payload: { transactionId: string; providerValidationId?: string; providerTransactionId?: string },
): Promise<PaymentCallbackResult> => {
  const payment = await getPaymentCollection(db).findOne({ transactionId: payload.transactionId });
  if (!payment) {
    throw new PaymentServiceError(404, "NOT_FOUND", "Payment record not found for transaction.");
  }

  if (payment.status === "paid") {
    // Never overwrite a paid record.
    return buildCallbackResult(payment, "cancel", true);
  }
  if (payment.status === "failed" || payment.status === "cancelled" || payment.status === "refunded") {
    return buildCallbackResult(payment, "cancel", true);
  }

  const updated = await markPaymentFailedOrCancelled(db, payment, "cancelled", {
    providerTransactionId: payload.providerTransactionId,
    providerValidationId: payload.providerValidationId,
    gatewayStatus: "CANCELLED",
  });
  return buildCallbackResult(updated, "cancel", updated.status !== "cancelled");
};
