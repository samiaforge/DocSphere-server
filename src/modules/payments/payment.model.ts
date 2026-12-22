import type { Collection, Db, IndexDescription } from "mongodb";
import type { Payment } from "./payment.interface.ts";

export const PAYMENT_COLLECTION = "payments" as const;

export type PaymentDocument = Payment;

export const paymentIndexes: IndexDescription[] = [
  {
    // Gateway `tran_id` must never be reused across payment attempts.
    key: { transactionId: 1 },
    unique: true,
    name: "uniq_payments_transaction_id",
  },
  {
    // Payment history for one appointment / receipt lookup.
    key: { bookingId: 1, createdAt: -1 },
    name: "idx_payments_booking_createdAt",
  },
  {
    // Patient payment history.
    key: { patientUserId: 1, createdAt: -1 },
    name: "idx_payments_patient_createdAt",
  },
  {
    // Admin transaction audit filtering by status.
    key: { status: 1, timestamp: -1 },
    name: "idx_payments_status_timestamp",
  },
  {
    // Gateway transaction lookup after callback validation.
    key: { providerTransactionId: 1 },
    partialFilterExpression: { providerTransactionId: { $type: "string" } },
    name: "idx_payments_provider_transaction",
  },
  {
    // A paid payment must map to exactly one appointment, even across retries.
    key: { bookingId: 1 },
    unique: true,
    partialFilterExpression: { status: "paid" },
    name: "uniq_payments_paid_booking",
  },
];

/**
 * Indexes left behind by the pre-SSLCommerz payment schema. They reference
 * fields that are no longer written (so every new document has `null` there)
 * and the unique `sessionId` index rejects every insert after the first one.
 */
const legacyPaymentIndexNames = [
  "uniq_payments_sessionId",
  "idx_payments_appointment_createdAt",
  "uniq_payments_paid_appointment",
] as const;

export const getPaymentCollection = (db: Db): Collection<PaymentDocument> => {
  return db.collection<PaymentDocument>(PAYMENT_COLLECTION);
};

export const ensurePaymentIndexes = async (db: Db): Promise<void> => {
  const collection = getPaymentCollection(db);

  const existingNames = new Set<string>();
  try {
    for (const index of await collection.indexes()) {
      if (index.name) existingNames.add(index.name);
    }
  } catch (error) {
    // 26 = NamespaceNotFound: the collection does not exist yet and will be
    // created by createIndexes below. Any other failure is a real error.
    if ((error as { code?: unknown }).code !== 26) throw error;
  }

  for (const name of legacyPaymentIndexNames) {
    if (existingNames.has(name)) {
      await collection.dropIndex(name);
    }
  }

  await collection.createIndexes(paymentIndexes);
};
