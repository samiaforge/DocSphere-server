import type { Db } from "mongodb";
import type {
  Department,
  DepartmentWithCount,
} from "./department.interface.js";
import { getDepartmentCollection } from "./department.model.js";

const DOCTOR_COLLECTION = "doctor_profiles";

export const listActiveDepartmentNames = async (db: Db): Promise<string[]> => {
  const departmentCollection = getDepartmentCollection(db);

  const departments = await departmentCollection
    .find({ isActive: true }, { projection: { _id: 0, name: 1 } })
    .sort({ sortOrder: 1, name: 1 })
    .toArray();

  return departments
    .map((department) => department.name)
    .filter((name) => typeof name === "string" && name.trim().length > 0);
};

export const listDepartments = async (
  db: Db,
): Promise<DepartmentWithCount[]> => {
  const departmentCollection = getDepartmentCollection(db);

  // Get all active departments in display order.
  const departments = await departmentCollection
    .find({ isActive: true })
    .sort({ sortOrder: 1, name: 1 })
    .toArray();

  // Calculate verified doctor count department-wise.
  const doctorCounts = await db
    .collection(DOCTOR_COLLECTION)
    .aggregate<{
      _id: string;
      verifiedDoctorCount: number;
    }>([
      {
        $match: {
          applicationStatus: "approved",
          accountStatus: "active",
          profileCompleted: true,
          isVerifiedBadge: true,
        },
      },
      {
        $group: {
          _id: "$department",
          verifiedDoctorCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  // Convert aggregation results into a lookup map.
  const countMap = new Map(
    doctorCounts.map((item) => [
      item._id,
      item.verifiedDoctorCount,
    ]),
  );

  // Attach the actual count to each department.
  return departments.map((department) => ({
    ...department,
    verifiedDoctorCount: countMap.get(department.name) ?? 0,
  }));
};