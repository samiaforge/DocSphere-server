import type { Collection, Db, IndexDescription } from "mongodb";
import type { Appointment } from "./appointment.interface.ts";

export const APPOINTMENT_COLLECTION = "appointments" as const;

export type AppointmentDocument = Appointment;

export const appointmentIndexes: IndexDescription[] = [
  {
    // Slot reservation lookups (active appointment for a slot).
    key: { slotId: 1, status: 1 },
    name: "idx_appointments_slot_status",
  },
  {
    // Double-booking checks by doctor/date/time and operator patient queue.
    key: { doctorId: 1, date: 1, startTime: 1, endTime: 1, status: 1 },
    name: "idx_appointments_doctor_time_status",
  },
  {
    // Patient "My Appointments" listing.
    key: { patientUserId: 1, createdAt: -1 },
    name: "idx_appointments_patient_createdAt",
  },
  {
    // Unpaid-timeout cancellation sweep over pending/unpaid appointments.
    key: { status: 1, paymentStatus: 1 },
    name: "idx_appointments_status_payment",
  },
  {
    // Database-level backstop for double-booking: at most one active
    // (pending or in-progress) appointment can exist for the same doctor,
    // date and start time.
    key: { doctorId: 1, date: 1, startTime: 1 },
    unique: true,
    partialFilterExpression: {
      status: { $in: ["pending", "in-progress"] },
    },
    name: "uniq_appointments_active_doctor_time",
  },
];

export const getAppointmentCollection = (
  db: Db,
): Collection<AppointmentDocument> => {
  return db.collection<AppointmentDocument>(APPOINTMENT_COLLECTION);
};

export const ensureAppointmentIndexes = async (db: Db): Promise<void> => {
  await getAppointmentCollection(db).createIndexes(appointmentIndexes);
};
