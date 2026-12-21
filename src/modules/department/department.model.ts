import type { Collection, Db, IndexDescription } from "mongodb";

export const DEPARTMENT_COLLECTION = "departments" as const;

export interface DepartmentDocument {
  _id?: import("mongodb").ObjectId;
  name: string;
  slug: string;
  description: string;
  /** Lucide icon name. Older documents may only have `icon`. */
  iconName?: string;
  /** Legacy alias kept for the existing public API. */
  icon: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export const departmentIndexes: IndexDescription[] = [
  {
    key: { slug: 1 },
    unique: true,
    name: "uniq_departments_slug",
  },
  {
    key: { isActive: 1, sortOrder: 1 },
    name: "idx_departments_active_sortOrder",
  },
];

export const getDepartmentCollection = (
  db: Db,
): Collection<DepartmentDocument> => {
  return db.collection<DepartmentDocument>(DEPARTMENT_COLLECTION);
};
