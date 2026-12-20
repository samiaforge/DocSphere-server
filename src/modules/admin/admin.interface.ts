import type { ObjectId } from "mongodb";
import type { DoctorApplicationStatus } from "../doctor/doctor.interface.ts";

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
