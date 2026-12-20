import type { ObjectId } from "mongodb";

export const SLOT_MODES = ["online", "in-person"] as const;

export type SlotMode = (typeof SLOT_MODES)[number];

export const SLOT_STATUSES = ["available", "booked", "cancelled"] as const;

export type SlotStatus = (typeof SLOT_STATUSES)[number];

/**
 * Operator consultation slot stored in MongoDB.
 *
 * Design notes:
 * - `doctorId` references the doctor profile `_id` and is always derived from
 *   the authenticated user's session, never from client input.
 * - `clinicAffiliation` is a snapshot of the doctor profile at write time and
 *   is also derived from the authenticated doctor profile.
 * - `date` is stored as a timezone-independent `YYYY-MM-DD` string and times as
 *   zero-padded 24-hour `HH:mm` strings so overlap checks can compare them
 *   lexicographically.
 * - `status: "booked"` is server-controlled: it is set atomically when a
 *   patient books the slot and released when the appointment is cancelled.
 */
export interface ConsultationSlot {
  _id?: ObjectId;
  doctorId: ObjectId;
  clinicAffiliation?: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFeeBDT: number;
  mode: SlotMode;
  status: SlotStatus;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Public-safe slot shape for patient booking. Doctor display fields are joined
 * from the doctor profile and the linked Better Auth user.
 */
export interface PublicAvailableSlot {
  _id: ObjectId;
  doctorId: ObjectId;
  clinicAffiliation: string | null;
  date: string;
  startTime: string;
  endTime: string;
  consultationFeeBDT: number;
  mode: SlotMode;
  status: SlotStatus;
  doctor: PublicAvailableSlotDoctor | null;
}

export interface PublicAvailableSlotDoctor {
  _id: ObjectId;
  name: string | null;
  specialtyTitle: string;
  department: string;
  profileImagePath: string | null;
  city: string;
  isVerifiedBadge: boolean;
}
