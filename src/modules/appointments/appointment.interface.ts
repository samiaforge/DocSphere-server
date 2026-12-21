import type { ObjectId } from "mongodb";
import type { SlotMode } from "../slot/slot.interface.ts";

export const APPOINTMENT_STATUSES = [
  "pending",
  "in-progress",
  "completed",
  "cancelled",
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/**
 * Statuses that hold a consultation slot. A new booking must not collide with
 * any of these; both `pending` and `in-progress` appointments reserve the slot
 * until the consultation is completed.
 */
export const ACTIVE_APPOINTMENT_STATUSES = [
  "pending",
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

/**
 * Patient-row actions derived on the server from the persisted appointment
 * status and payment state, so the client never decides them on its own.
 */
export interface AppointmentPatientActions {
  canPay: boolean;
  canCancel: boolean;
  canJoin: boolean;
}

/**
 * Patient dashboard appointment row. In addition to the base view it carries
 * the Jitsi meeting URL (online + paid appointments only) and the actions the
 * patient may perform on that row.
 */
export interface PatientAppointmentView extends AppointmentView {
  meetingUrl: string | null;
  actions: AppointmentPatientActions;
}
