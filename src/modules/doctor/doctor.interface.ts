import type { ObjectId } from "mongodb";

export type DoctorDepartment = string;

export const DOCTOR_APPLICATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;

export type DoctorApplicationStatus =
  (typeof DOCTOR_APPLICATION_STATUSES)[number];

export const DOCTOR_ACCOUNT_STATUSES = ["active", "inactive"] as const;

export type DoctorAccountStatus = (typeof DOCTOR_ACCOUNT_STATUSES)[number];

/**
 * Embedded admin review metadata for doctor onboarding/verification decisions.
 * Approval/rejection is restricted to admins at the API/auth layer.
 */
export interface DoctorAdminReview {
  reviewedByUserId?: ObjectId;
  reviewedAt?: Date;
  reviewNote?: string;
}

/**
 * Doctor profile document stored in MongoDB.
 *
 * Design notes:
 * - `userId` links to an existing Better Auth user document `_id` (Better Auth owns auth/roles).
 * - This module stores doctor domain/profile data only (no duplicate auth user model).
 * - `profileImagePath` stores a public image reference (e.g. "/doctors/name.jpg"
 *   or an ImgBB URL such as "https://i.ibb.co/..."), not binary image data.
 * - `licenseDocumentRef` stores an existing document storage reference/path, not file bytes.
 * - `medicalLicenseUrl` stores the uploaded medical license/certificate image URL
 *   returned by the ImgBB upload endpoint; it is optional for legacy profiles.
 */
export interface DoctorProfile {
  _id?: ObjectId;
  userId: ObjectId;

  // Professional information
  department: DoctorDepartment;
  specialtyTitle: string;
  qualifications: string[];
  yearsOfExperience: number;
  professionalDescription: string;
  consultationFeeBDT: number;
  medicalLicenseNumber: string;

  // Profile information
  profileImagePath?: string;
  city: string;
  clinicAffiliation?: string;

  // Onboarding and approval
  profileCompleted: boolean;
  medicalLicenseUrl?: string;
  licenseDocumentRef?: string;
  applicationStatus: DoctorApplicationStatus;
  isVerifiedBadge: boolean;
  accountStatus: DoctorAccountStatus;
  adminReview?: DoctorAdminReview;

  // Audit timestamps
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Input shape for creating a doctor profile record.
 * Application/account/verification/admin-review fields are intentionally excluded
 * so system defaults are enforced by service logic.
 */
export interface DoctorProfileCreateInput {
  userId: ObjectId;
  department: DoctorDepartment;
  specialtyTitle: string;
  qualifications: string[];
  yearsOfExperience: number;
  professionalDescription?: string;
  consultationFeeBDT: number;
  medicalLicenseNumber: string;
  medicalLicenseUrl: string;
  profileImagePath?: string;
  city: string;
  clinicAffiliation?: string;
}

/**
 * Public-safe doctor profile shape for approved listings/details.
 * Internal/sensitive identity, licensing, and review fields are omitted.
 */
export type DoctorPublicProfile = Omit<
  DoctorProfile,
  | "userId"
  | "medicalLicenseNumber"
  | "licenseDocumentRef"
  | "medicalLicenseUrl"
  | "adminReview"
>;

/**
 * Public doctor listing item enriched with the doctor's display name
 * from the Better Auth user record (resolved via doctorProfile.userId).
 */
export type DoctorPublicListItem = DoctorPublicProfile & {
  name: string | null;
};
