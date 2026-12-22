import type { Db, WithId } from "mongodb";
import { ObjectId } from "mongodb";

import type { AuthenticatedUser } from "../../types/auth.ts";
import { getBetterAuthUserCollection } from "../admin/admin.model.ts";
import { getAppointmentCollection } from "../appointments/appointment.model.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type { Payment } from "../payments/payment.interface.ts";
import { getPaymentCollection } from "../payments/payment.model.ts";

/**
 * Account-aware chat context. When a signed-in user asks about their own
 * appointments or payments, the chat route looks the data up here and passes
 * it to Gemini as context. Lookups are scoped by the verified JWT identity:
 * patients only see their own records, while admin/operator payment lookups
 * are platform-wide.
 */

const APPOINTMENT_INTENT = /\b(appointment|appointments|booking|bookings)\b/i;
const PAYMENT_INTENT =
  /\b(payment|payments|pay|paid|transaction|transactions|trx|txn|receipt|invoice|refund|refunded)\b/i;
const DATA_REQUEST =
  /\b(my|mine|latest|last|recent|current|next|upcoming|status|confirmation|confirmed|id|details|show|list|history)\b/i;

const formatDateTime = (value: Date | null | undefined): string =>
  value
    ? `${value.toISOString().replace("T", " ").slice(0, 16)} UTC`
    : "unknown";

const toAmountBDT = (amountMinor: { toString(): string }): string => {
  const amount = Number(amountMinor.toString()) / 100;
  return Number.isFinite(amount) ? amount.toFixed(2) : "unknown";
};

const describePayment = (payment: WithId<Payment>): string =>
  [
    "Latest payment:",
    `- Transaction ID: ${payment.transactionId}`,
    payment.providerTransactionId
      ? `- Gateway transaction ID: ${payment.providerTransactionId}`
      : null,
    `- Status: ${payment.status}`,
    `- Amount: ${toAmountBDT(payment.amount.amountMinor)} ${payment.amount.currency}`,
    `- Provider: ${payment.provider}`,
    `- Booking ID: ${payment.bookingId.toHexString()}`,
    `- Created: ${formatDateTime(payment.createdAt)}`,
    payment.receivedAt
      ? `- Paid at: ${formatDateTime(payment.receivedAt)}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

const describeAppointment = async (
  db: Db,
  patientUserId: ObjectId,
): Promise<string | null> => {
  const appointment = await getAppointmentCollection(db).findOne(
    { patientUserId },
    { sort: { createdAt: -1, _id: -1 } },
  );
  if (!appointment) return null;

  const doctor = await getDoctorProfileCollection(db).findOne({
    _id: appointment.doctorId,
  });

  let doctorName: string | null = null;
  if (doctor) {
    const doctorUser = await getBetterAuthUserCollection(db).findOne(
      {
        _id: { $in: [doctor.userId, doctor.userId.toHexString()] },
      },
      { projection: { name: 1 } },
    );
    doctorName = typeof doctorUser?.name === "string" ? doctorUser.name : null;
  }

  const payment = await getPaymentCollection(db).findOne(
    { bookingId: appointment._id },
    { sort: { createdAt: -1, _id: -1 } },
  );

  return [
    "Latest appointment:",
    `- Booking ID: ${appointment._id.toHexString()}`,
    `- Doctor: ${doctorName ?? "unknown"}${
      doctor ? ` (${doctor.specialtyTitle}, ${doctor.department})` : ""
    }`,
    `- Date and time: ${appointment.date} ${appointment.startTime}-${appointment.endTime}`,
    `- Mode: ${appointment.mode}`,
    `- Appointment status: ${appointment.status}`,
    `- Payment status: ${appointment.paymentStatus ?? "unpaid"}`,
    `- Consultation fee: ${appointment.consultationFeeBDT} BDT`,
    appointment.clinicAffiliation
      ? `- Clinic: ${appointment.clinicAffiliation}`
      : null,
    `- Booked on: ${formatDateTime(appointment.createdAt)}`,
    payment
      ? `- Associated payment transaction ID: ${payment.transactionId} (${payment.status})`
      : "- Associated payment transaction ID: none yet",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
};

/**
 * Returns a plain-text data block for the prompt, or null when the message is
 * not asking for account data or the signed-in role has nothing to look up.
 */
export async function buildAccountContext(
  db: Db,
  actor: AuthenticatedUser,
  message: string,
): Promise<string | null> {
  const wantsAppointment =
    APPOINTMENT_INTENT.test(message) && DATA_REQUEST.test(message);
  const wantsPayment =
    PAYMENT_INTENT.test(message) && DATA_REQUEST.test(message);

  if (!wantsAppointment && !wantsPayment) return null;

  const blocks: string[] = [];

  if (actor.role === "user") {
    if (!ObjectId.isValid(actor.id)) return null;
    const patientUserId = new ObjectId(actor.id);

    if (wantsAppointment) {
      blocks.push(
        (await describeAppointment(db, patientUserId)) ??
          "The patient has no appointments yet.",
      );
    }

    if (wantsPayment) {
      const payment = await getPaymentCollection(db).findOne(
        { patientUserId },
        { sort: { createdAt: -1, _id: -1 } },
      );
      blocks.push(
        payment ? describePayment(payment) : "The patient has no payments yet.",
      );
    }
  } else if (wantsPayment) {
    // Admin and operator lookups are platform-wide, not scoped to one patient.
    const payment = await getPaymentCollection(db).findOne(
      {},
      { sort: { createdAt: -1, _id: -1 } },
    );
    blocks.push(
      payment ? describePayment(payment) : "There are no payments yet.",
    );
  }

  if (blocks.length === 0) return null;

  const roleLabel = actor.role === "user" ? "patient" : actor.role;
  return [`Signed-in user role: ${roleLabel}`, ...blocks].join("\n\n");
}
