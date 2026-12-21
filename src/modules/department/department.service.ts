import {
  ObjectId,
  type Db,
  type Filter,
  type WithId,
} from "mongodb";
import type {
  DepartmentAdminView,
  DepartmentWithCount,
} from "./department.interface.js";
import { getDepartmentCollection } from "./department.model.js";
import type { DepartmentDocument } from "./department.model.js";
import type {
  DepartmentCreatePayload,
  DepartmentUpdatePayload,
} from "./department.validation.js";

const DOCTOR_COLLECTION = "doctor_profiles";
const DEFAULT_ICON_NAME = "stethoscope";

export type DepartmentServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export class DepartmentServiceError extends Error {
  statusCode: number;
  code: DepartmentServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: DepartmentServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "DepartmentServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const slugify = (name: string): string => {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  // Non-Latin names can normalize to an empty slug; keep it unique and valid.
  return slug || `department-${new ObjectId().toHexString().slice(-8)}`;
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

type DepartmentDoctorCounts = {
  specialistCount: number;
  verifiedDoctorCount: number;
};

/**
 * Department names are stored denormalized on doctor profiles, so matching is
 * normalized (trim/collapse whitespace/lowercase) to stay robust against
 * legacy casing or spacing differences. Duplicate department names are
 * rejected case-insensitively, so a normalized key identifies one department.
 */
const normalizeDepartmentKey = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ").toLowerCase();
  return normalized.length > 0 ? normalized : null;
};

const departmentNamePattern = (departmentName: string): string => {
  const tokens = departmentName.trim().split(/\s+/).map(escapeRegex);
  return `^\\s*${tokens.join("\\s+")}\\s*$`;
};

/**
 * Single source of truth for department counts, computed live from the
 * `doctor_profiles` collection (never stored on the department document):
 * - specialistCount: approved + active doctor accounts.
 * - verifiedDoctorCount: the above, restricted to verified badges.
 */
const getDepartmentDoctorCounts = async (
  db: Db,
): Promise<Map<string, DepartmentDoctorCounts>> => {
  const rows = await db
    .collection(DOCTOR_COLLECTION)
    .aggregate<{
      _id: unknown;
      specialistCount: number;
      verifiedDoctorCount: number;
    }>([
      {
        $match: {
          applicationStatus: "approved",
          accountStatus: "active",
        },
      },
      {
        $group: {
          _id: "$department",
          specialistCount: { $sum: 1 },
          verifiedDoctorCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$profileCompleted", true] },
                    { $eq: ["$isVerifiedBadge", true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ])
    .toArray();

  const counts = new Map<string, DepartmentDoctorCounts>();

  for (const row of rows) {
    const key = normalizeDepartmentKey(row._id);
    if (!key) continue;

    const current = counts.get(key);
    if (current) {
      current.specialistCount += row.specialistCount;
      current.verifiedDoctorCount += row.verifiedDoctorCount;
    } else {
      counts.set(key, {
        specialistCount: row.specialistCount,
        verifiedDoctorCount: row.verifiedDoctorCount,
      });
    }
  }

  return counts;
};

/** Count of approved, active specialists for one department. */
const countSpecialists = async (
  db: Db,
  departmentName: string,
): Promise<number> => {
  const key = normalizeDepartmentKey(departmentName);
  if (!key) return 0;

  return db.collection(DOCTOR_COLLECTION).countDocuments({
    department: {
      $regex: departmentNamePattern(departmentName),
      $options: "i",
    },
    applicationStatus: "approved",
    accountStatus: "active",
  });
};

const toAdminView = (
  document: WithId<DepartmentDocument>,
  specialistCount: number,
): DepartmentAdminView => {
  const iconName = document.iconName ?? document.icon ?? DEFAULT_ICON_NAME;

  return {
    _id: document._id,
    name: document.name,
    slug: document.slug,
    description: document.description,
    iconName,
    icon: iconName,
    status: document.isActive ? "active" : "inactive",
    isActive: document.isActive,
    sortOrder: document.sortOrder,
    specialistCount,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
};

const assertUniqueName = async (
  collection: ReturnType<typeof getDepartmentCollection>,
  name: string,
  excludeId?: ObjectId,
): Promise<void> => {
  const tokens = name.split(/\s+/).map(escapeRegex);
  const filter: Filter<DepartmentDocument> = {
    name: { $regex: `^\\s*${tokens.join("\\s+")}\\s*$`, $options: "i" },
  };
  if (excludeId) filter._id = { $ne: excludeId };

  const existing = await collection.findOne(filter, { projection: { _id: 1 } });
  if (existing) {
    throw new DepartmentServiceError(
      409,
      "CONFLICT",
      "A department with this name already exists.",
    );
  }
};

const assertUniqueSlug = async (
  collection: ReturnType<typeof getDepartmentCollection>,
  slug: string,
  excludeId?: ObjectId,
): Promise<void> => {
  const filter: Filter<DepartmentDocument> = { slug };
  if (excludeId) filter._id = { $ne: excludeId };

  const existing = await collection.findOne(filter, { projection: { _id: 1 } });
  if (existing) {
    throw new DepartmentServiceError(
      409,
      "CONFLICT",
      "A department with a similar name already exists.",
    );
  }
};

const getNextSortOrder = async (
  collection: ReturnType<typeof getDepartmentCollection>,
): Promise<number> => {
  const last = await collection
    .find({}, { projection: { sortOrder: 1 } })
    .sort({ sortOrder: -1 })
    .limit(1)
    .next();

  const max = typeof last?.sortOrder === "number" ? last.sortOrder : 0;
  return max + 1;
};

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

  // Doctor counts are derived from doctor_profiles, keyed by department name.
  const doctorCounts = await getDepartmentDoctorCounts(db);

  return departments.map((department) => {
    const iconName =
      department.iconName ?? department.icon ?? DEFAULT_ICON_NAME;
    const counts = doctorCounts.get(
      normalizeDepartmentKey(department.name) ?? "",
    );

    return {
      ...department,
      iconName,
      icon: iconName,
      specialistCount: counts?.specialistCount ?? 0,
      verifiedDoctorCount: counts?.verifiedDoctorCount ?? 0,
    };
  });
};

/**
 * Admin department list: unlike the public listing this includes inactive
 * departments and exposes the admin view fields (status, specialistCount).
 */
export const listAdminDepartments = async (
  db: Db,
): Promise<DepartmentAdminView[]> => {
  const departmentCollection = getDepartmentCollection(db);

  const departments = await departmentCollection
    .find({})
    .sort({ sortOrder: 1, name: 1 })
    .toArray();

  const doctorCounts = await getDepartmentDoctorCounts(db);

  return departments.map((department) => {
    const counts = doctorCounts.get(
      normalizeDepartmentKey(department.name) ?? "",
    );

    return toAdminView(department, counts?.specialistCount ?? 0);
  });
};

export const createDepartment = async (
  db: Db,
  payload: DepartmentCreatePayload,
): Promise<DepartmentAdminView> => {
  const collection = getDepartmentCollection(db);

  await assertUniqueName(collection, payload.name);

  const slug = slugify(payload.name);
  await assertUniqueSlug(collection, slug);

  const now = new Date();
  const document: DepartmentDocument = {
    name: payload.name,
    slug,
    description: payload.description,
    iconName: payload.iconName,
    icon: payload.iconName,
    isActive: payload.status === "active",
    sortOrder: await getNextSortOrder(collection),
    createdAt: now,
    updatedAt: now,
  };

  try {
    const result = await collection.insertOne(document);
    const created: WithId<DepartmentDocument> = {
      ...document,
      _id: result.insertedId,
    };
    const specialistCount = await countSpecialists(db, created.name);
    return toAdminView(created, specialistCount);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new DepartmentServiceError(
        409,
        "CONFLICT",
        "A department with this name already exists.",
      );
    }
    throw error;
  }
};

export const updateDepartment = async (
  db: Db,
  departmentId: ObjectId,
  payload: DepartmentUpdatePayload,
): Promise<DepartmentAdminView> => {
  const collection = getDepartmentCollection(db);

  const existing = await collection.findOne({ _id: departmentId });
  if (!existing) {
    throw new DepartmentServiceError(
      404,
      "NOT_FOUND",
      "Department not found.",
    );
  }

  const updates: Partial<DepartmentDocument> = { updatedAt: new Date() };

  if (payload.name !== undefined) {
    await assertUniqueName(collection, payload.name, departmentId);
    const slug = slugify(payload.name);
    await assertUniqueSlug(collection, slug, departmentId);
    updates.name = payload.name;
    updates.slug = slug;
  }

  if (payload.description !== undefined) {
    updates.description = payload.description;
  }

  if (payload.iconName !== undefined) {
    updates.iconName = payload.iconName;
    // Keep the legacy public API field in sync.
    updates.icon = payload.iconName;
  }

  if (payload.status !== undefined) {
    updates.isActive = payload.status === "active";
  }

  try {
    const updated = await collection.findOneAndUpdate(
      { _id: departmentId },
      { $set: updates },
      { returnDocument: "after" },
    );

    if (!updated) {
      throw new DepartmentServiceError(
        404,
        "NOT_FOUND",
        "Department not found.",
      );
    }

    const specialistCount = await countSpecialists(db, updated.name);
    return toAdminView(updated, specialistCount);
  } catch (error) {
    if (error instanceof DepartmentServiceError) throw error;
    if (isDuplicateKeyError(error)) {
      throw new DepartmentServiceError(
        409,
        "CONFLICT",
        "A department with this name already exists.",
      );
    }
    throw error;
  }
};

export const deleteDepartment = async (
  db: Db,
  departmentId: ObjectId,
): Promise<DepartmentAdminView> => {
  const collection = getDepartmentCollection(db);

  const deleted = await collection.findOneAndDelete({ _id: departmentId });
  if (!deleted) {
    throw new DepartmentServiceError(
      404,
      "NOT_FOUND",
      "Department not found.",
    );
  }

  const specialistCount = await countSpecialists(db, deleted.name);
  return toAdminView(deleted, specialistCount);
};
