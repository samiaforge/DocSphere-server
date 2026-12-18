import type { Collection, Db, IndexDescription } from "mongodb";
import type { DoctorProfile } from "./doctor.interface.ts";

export const DOCTOR_COLLECTION = "doctor_profiles" as const;

/**
 * Native MongoDB "model" helpers for the Doctor module.
 *
 * The backend currently uses the MongoDB driver (no Mongoose). This file defines
 * the collection name, typed collection accessor, and index definitions for the
 * doctor profile domain model without implementing queries/services.
 */
export type DoctorProfileDocument = DoctorProfile;

export const doctorProfileIndexes: IndexDescription[] = [
  {
    // One doctor profile per authenticated Better Auth user.
    key: { userId: 1 },
    unique: true,
    name: "uniq_doctor_profiles_userId",
  },
  {
    // Admin onboarding queue: review pending applications newest-first.
    key: { applicationStatus: 1, createdAt: -1 },
    name: "idx_doctor_profiles_applicationStatus_createdAt",
  },
  {
    // Public listing gate + common filters (approved/active/completed profiles by department/city).
    key: {
      applicationStatus: 1,
      accountStatus: 1,
      profileCompleted: 1,
      department: 1,
      city: 1,
    },
    name: "idx_doctor_profiles_public_listing_filters",
  },
  {
    // Supports uniqueness/conflict checks for BMDC/medical license numbers.
    key: { medicalLicenseNumber: 1 },
    unique: true,
    name: "uniq_doctor_profiles_medicalLicenseNumber",
  },
];

export const getDoctorProfileCollection = (
  db: Db,
): Collection<DoctorProfileDocument> => {
  return db.collection<DoctorProfileDocument>(DOCTOR_COLLECTION);
};
