import type { ObjectId } from "mongodb";

export interface Department {
  _id?: ObjectId;
  name: string;
  slug: string;
  description: string;
  icon: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepartmentWithCount extends Department {
  verifiedDoctorCount: number;
}