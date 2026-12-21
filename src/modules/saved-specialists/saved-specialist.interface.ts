import type { ObjectId } from "mongodb";

/**
 * A saved specialist bookmark. One document links a patient (Better Auth user)
 * to a doctor profile; the unique index on (patientUserId, doctorId) makes
 * duplicate saves impossible.
 */
export interface SavedSpecialist {
  _id?: ObjectId;
  patientUserId: ObjectId;
  doctorId: ObjectId;
  createdAt: Date;
}

/**
 * API-facing saved specialist enriched with public doctor display data. The
 * doctor's linked Better Auth user id is never exposed.
 */
export interface SavedSpecialistView {
  doctorId: string;
  name: string | null;
  specialtyTitle: string;
  department: string;
  profileImagePath: string | null;
  city: string;
  clinicAffiliation: string | null;
  consultationFeeBDT: number;
  isVerifiedBadge: boolean;
  savedAt: Date;
}
