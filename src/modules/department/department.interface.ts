import type { ObjectId } from "mongodb";

export interface Department {
  _id?: ObjectId;
  name: string;
  slug: string;
  description: string;
  /** Lucide icon name managed by the admin API. */
  iconName: string;
  /** Legacy alias kept in sync for the existing public API. */
  icon: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepartmentWithCount extends Department {
  /** Approved + active specialists in the department (admin-facing count). */
  specialistCount: number;
  /** Approved + active specialists that also have a verified badge. */
  verifiedDoctorCount: number;
}

export type DepartmentStatus = "active" | "inactive";

/** Admin-facing department shape with a live specialist count. */
export interface DepartmentAdminView {
  _id: ObjectId;
  name: string;
  slug: string;
  description: string;
  iconName: string;
  icon: string;
  status: DepartmentStatus;
  isActive: boolean;
  sortOrder: number;
  specialistCount: number;
  createdAt: Date;
  updatedAt: Date;
}
