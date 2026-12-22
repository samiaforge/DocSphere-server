import type { Long, ObjectId } from "mongodb";

export const PAYMENT_PROVIDERS = ["SSLCOMMERZ"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];


export const PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "failed",
  "cancelled",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_CURRENCIES = ["BDT"] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

/** Gateway redirect callback outcomes required by the SRS. */
export const PAYMENT_CALLBACK_OUTCOMES = ["success", "fail", "cancel"] as const;
export type PaymentCallbackOutcome = (typeof PAYMENT_CALLBACK_OUTCOMES)[number];

/** Money stored in minor units (paisa) to avoid floating point drift. */
export interface Money {
  amountMinor: Long;
  currency: PaymentCurrency;
}


export interface Payment {
  _id?: ObjectId;
  transactionId: string;
  bookingId: ObjectId;
  patientUserId: ObjectId;
  provider: PaymentProvider;
  providerTransactionId?: string | null;
  providerValidationId?: string | null;
  status: PaymentStatus;
  amount: Money;
  /** SSLCommerz session key returned by session initialization. */
  gatewaySessionKey?: string | null;
  /** Hosted SSLCommerz checkout URL returned by session initialization. */
  gatewayPageUrl?: string | null;
  /** Raw gateway `status` from session initialization. */
  gatewayStatus?: string | null;
  gatewayInitializedAt?: Date | null;
  /** Set once the gateway confirms a completed payment. */
  receivedAt?: Date | null;
  timestamp: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * API-facing payment. Converts the stored `Long` minor-unit amount into a
 * plain BDT number for patient receipts and the admin transaction audit.
 */
export interface PaymentView
  extends Omit<Payment, "_id" | "amount" | "receivedAt"> {
  _id: ObjectId;
  amountBDT: number;
  receivedAt: Date | null;
}

/** Result of initializing a hosted SSLCommerz session. */
export interface PaymentInitiationResult {
  payment: PaymentView;
  gateway: {
    provider: PaymentProvider;
    initialized: boolean;
    sessionKey: string | null;
    gatewayPageUrl: string;
  };
}
