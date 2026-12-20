import type { ObjectId } from "mongodb";
import type { SlotMode } from "../slot/slot.interface.ts";

export const APPOINTMENT_STATUSES = [
  "pending",
  "confirmed",
  "in-progress",
  "completed",
  "cancelled",
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/**
 * Statuses that hold a consultation slot. A new booking must not collide with
 * any of these; `confirmed` is explicitly included per the double-booking
 * requirement, and `pending`/`in-progress` are included so an unpaid or active
 * booking cannot be double-sold before or after payment.
 */
export const ACTIVE_APPOINTMENT_STATUSES = [
  "pending",
  "confirmed",
  "in-progress",
] as const;

export type ActiveAppointmentStatus =
  (typeof ACTIVE_APPOINTMENT_STATUSES)[number];

/**
 * Payment state of a booking. Persisted on the appointment so the operator
 * queue always reads real data; the payment module owns transitions to `paid`
 * or `refunded`.
 */
export const APPOINTMENT_PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "refunded",
] as const;

export type AppointmentPaymentStatus =
  (typeof APPOINTMENT_PAYMENT_STATUSES)[number];

/**
 * Patient booking for one consultation slot.
 *
 * `doctorId`, `date`, `startTime`, `endTime`, `mode`, fee and clinic affiliation
 * are copied from the slot at booking time so the appointment record stays
 * readable even if the slot is later changed or removed.
 */
export interface Appointment {
  _id?: ObjectId;
  patientUserId: ObjectId;
  doctorId: ObjectId;
  slotId: ObjectId;
  clinicAffiliation?: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: SlotMode;
  consultationFeeBDT: number;
  status: AppointmentStatus;
  /** Optional for appointments created before payment tracking existed. */
  paymentStatus?: AppointmentPaymentStatus;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AppointmentDoctorSummary {
  _id: ObjectId;
  name: string | null;
  specialtyTitle: string;
  department: string;
  profileImagePath: string | null;
  city: string;
  clinicAffiliation: string | null;
}

export interface AppointmentPatientSummary {
  name: string | null;
  email: string | null;
  profileImage: string | null;
}

/**
 * API-facing appointment with joined display data. Only safe public fields of
 * the linked users are included (never credentials, sessions or tokens).
 */
export interface AppointmentView extends Omit<Appointment, "_id"> {
  _id: ObjectId;
  paymentStatus: AppointmentPaymentStatus;
  doctor: AppointmentDoctorSummary | null;
  patient?: AppointmentPatientSummary;
}
