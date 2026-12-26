import type { ObjectId } from "mongodb";
import type {
  DoctorAccountStatus,
  DoctorAdminReview,
  DoctorApplicationStatus,
} from "../doctor/doctor.interface.ts";

/**
 * Admin-facing view of a doctor application awaiting verification.
 * Identity/display fields are joined from the Better Auth `user` collection.
 */
export interface AdminDoctorVerificationListItem {
  _id?: ObjectId;
  userId: ObjectId;
  name: string | null;
  email: string | null;
  profileImage: string | null;
  profileImagePath?: string | null;
  department: string;
  specialtyTitle: string;
  medicalLicenseNumber: string;
  consultationFeeBDT: number;
  clinicAffiliation: string | null;
  city: string;
  profileCompleted: boolean;
  applicationStatus: DoctorApplicationStatus;
  createdAt: Date;
}

export interface AdminDoctorVerificationListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface AdminDoctorVerificationListResult {
  data: AdminDoctorVerificationListItem[];
  meta: AdminDoctorVerificationListMeta;
}

/**
 * Safe subset of the Better Auth account linked to a doctor application.
 * Authentication secrets (password hashes, sessions, tokens) are never read
 * or returned by the admin module.
 */
export interface AdminDoctorAccountSummary {
  role: string | null;
  /** `unknown` when the Better Auth user document is missing. */
  status: "active" | "banned" | "unknown";
  emailVerified: boolean | null;
}

export type AdminUserRole = "user" | "operator" | "admin";

export type AdminUserStatus = "active" | "inactive";

/**
 * Safe admin-facing view of a Better Auth user. Only display/profile fields
 * are projected; authentication secrets (password hashes, sessions, tokens)
 * are never read or returned by the admin module.
 */
export interface AdminUserListItem {
  _id: string;
  name: string;
  email: string;
  image: string | null;
  role: AdminUserRole;
  status: AdminUserStatus;
  phone: string | null;
  bio: string | null;
  createdAt: Date | null;
}

export interface AdminUserListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface AdminUserListResult {
  data: AdminUserListItem[];
  meta: AdminUserListMeta;
}

/**
 * Admin-facing full detail of a single doctor application.
 * `adminReview` is read-only metadata; approval/rejection actions are separate.
 */
export interface AdminDoctorVerificationDetail {
  _id?: ObjectId;
  userId: ObjectId;
  name: string | null;
  email: string | null;
  profileImage: string | null;
  account: AdminDoctorAccountSummary;
  department: string;
  specialtyTitle: string;
  qualifications: string[];
  yearsOfExperience: number;
  professionalDescription: string;
  consultationFeeBDT: number;
  medicalLicenseNumber: string;
  profileImagePath: string | null;
  city: string;
  clinicAffiliation: string | null;
  profileCompleted: boolean;
  applicationStatus: DoctorApplicationStatus;
  isVerifiedBadge: boolean;
  accountStatus: DoctorAccountStatus;
  medicalLicenseUrl: string | null;
  licenseDocumentRef: string | null;
  adminReview: DoctorAdminReview | null;
  createdAt: Date;
  updatedAt: Date;
}
