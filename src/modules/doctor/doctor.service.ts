import { ObjectId, type Db, type Filter, type Sort } from "mongodb";
import type {
  DoctorDepartment,
  DoctorProfile,
  DoctorPublicListItem,
  DoctorPublicProfile,
} from "./doctor.interface.ts";
import { getDoctorProfileCollection } from "./doctor.model.ts";
import { listActiveDepartmentNames } from "../department/department.service.ts";
import type { DoctorRatingSummary } from "../reviews/review.interface.ts";
import { getDoctorRatingSummary } from "../reviews/review.service.ts";
import {
  isDoctorProfileComplete,
  type DoctorListQuery,
  type DoctorProfileCreatePayload,
  type DoctorProfileUpdatePayload,
} from "./doctor.validation.ts";

import type { UserRole } from "../../types/auth.ts";

export type ServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class DoctorServiceError extends Error {
  statusCode: number;
  code: ServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: ServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "DoctorServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface PublicDoctorListResult {
  data: DoctorPublicListItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}

const BETTER_AUTH_USER_COLLECTION = "user" as const;

type BetterAuthUserNameRecord = {
  _id: ObjectId | string;
  name?: unknown;
};

const PUBLIC_DOCTOR_PROJECTION = {
  department: 1,
  specialtyTitle: 1,
  qualifications: 1,
  yearsOfExperience: 1,
  professionalDescription: 1,
  consultationFeeBDT: 1,
  profileImagePath: 1,
  city: 1,
  clinicAffiliation: 1,
  profileCompleted: 1,
  applicationStatus: 1,
  isVerifiedBadge: 1,
  accountStatus: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

const PUBLIC_DOCTOR_LIST_PROJECTION = {
  ...PUBLIC_DOCTOR_PROJECTION,
  userId: 1,
} as const;

const toObjectId = (value: string | ObjectId, fieldName: string): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw new DoctorServiceError(400, "VALIDATION_ERROR", `Invalid ${fieldName}.`);
};

const assertActiveDepartment = async (
  db: Db,
  department: string,
  message: string,
): Promise<void> => {
  const activeDepartments = await listActiveDepartmentNames(db);
  if (activeDepartments.includes(department)) return;

  const detail =
    activeDepartments.length > 0
      ? `Field 'department' must be one of: ${activeDepartments.join(", ")}.`
      : "Field 'department' must reference an active department.";

  throw new DoctorServiceError(400, "VALIDATION_ERROR", message, [detail]);
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getSort = (sort: DoctorListQuery["sort"]): Sort => {
  switch (sort) {
    case "oldest":
      return { createdAt: 1, _id: 1 };
    case "fee_asc":
      return { consultationFeeBDT: 1, createdAt: -1, _id: -1 };
    case "fee_desc":
      return { consultationFeeBDT: -1, createdAt: -1, _id: -1 };
    case "experience_desc":
      return { yearsOfExperience: -1, createdAt: -1, _id: -1 };
    case "newest":
    default:
      return { createdAt: -1, _id: -1 };
  }
};

const resolveDoctorNamesByUserIds = async (
  db: Db,
  userIds: ObjectId[],
): Promise<Map<string, string | null>> => {
  const uniqueIds = Array.from(
    new Map(userIds.map((id) => [id.toString(), id])).values(),
  );
  const nameByUserId = new Map<string, string | null>();

  if (uniqueIds.length === 0) {
    return nameByUserId;
  }

  // The MongoDB adapter normally stores user ids as ObjectIds, but imported or
  // older Better Auth data can keep the 24-char hex string form. Match both so
  // the linked doctor name is resolved either way.
  const idMatchers: Array<ObjectId | string> = uniqueIds.flatMap((id) => [
    id,
    id.toHexString(),
  ]);

  const users = await db
    .collection<BetterAuthUserNameRecord>(BETTER_AUTH_USER_COLLECTION)
    .find(
      { _id: { $in: idMatchers } },
      { projection: { _id: 1, name: 1 } },
    )
    .toArray();

  for (const user of users) {
    nameByUserId.set(
      user._id.toString(),
      typeof user.name === "string" && user.name.trim().length > 0
        ? user.name
        : null,
    );
  }

  // Keep explicit nulls for missing/unreadable names so response shape is stable.
  for (const id of uniqueIds) {
    const key = id.toString();
    if (!nameByUserId.has(key)) {
      nameByUserId.set(key, null);
    }
  }

  return nameByUserId;
};

const isMongoDuplicateKeyError = (
  error: unknown,
): error is { code: number; keyPattern?: Record<string, unknown>; keyValue?: Record<string, unknown> } => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
};

const handleDuplicateKeyError = (error: unknown): never => {
  if (isMongoDuplicateKeyError(error)) {
    const keyPattern = error.keyPattern ?? {};
    if ("userId" in keyPattern) {
      throw new DoctorServiceError(
        409,
        "CONFLICT",
        "A doctor profile already exists for this user.",
      );
    }
    if ("medicalLicenseNumber" in keyPattern) {
      throw new DoctorServiceError(
        409,
        "CONFLICT",
        "A doctor profile with this medical license number already exists.",
      );
    }
    throw new DoctorServiceError(409, "CONFLICT", "Doctor profile already exists.");
  }
  throw error;
};

export const createDoctorProfile = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: DoctorProfileCreatePayload,
): Promise<DoctorProfile> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");
  const collection = getDoctorProfileCollection(db);

  // Explicitly reject duplicate applications even if the unique index has not
  // been initialized yet. The unique index still guards concurrent requests.
  const existing = await collection.findOne(
    { userId },
    { projection: { _id: 1 } },
  );
  if (existing) {
    throw new DoctorServiceError(
      409,
      "CONFLICT",
      "A doctor profile already exists for this user.",
    );
  }

  await assertActiveDepartment(db, payload.department, "Invalid doctor profile payload.");
  const now = new Date();

  const profileFields = {
    userId,
    department: payload.department,
    specialtyTitle: payload.specialtyTitle,
    qualifications: payload.qualifications,
    yearsOfExperience: payload.yearsOfExperience,
    // Legacy profiles keep their description; new registrations upload a
    // license document instead of submitting a description.
    professionalDescription: payload.professionalDescription ?? "",
    consultationFeeBDT: payload.consultationFeeBDT,
    medicalLicenseNumber: payload.medicalLicenseNumber,
    medicalLicenseUrl: payload.medicalLicenseUrl,
    city: payload.city,
  };

  const doc: Omit<DoctorProfile, "_id"> = {
    ...profileFields,
    // Server-controlled lifecycle field derived from the profile data.
    profileCompleted: isDoctorProfileComplete(profileFields),
    // Server-controlled defaults (never client-controlled).
    applicationStatus: "pending",
    accountStatus: "active",
    isVerifiedBadge: false,
    createdAt: now,
    updatedAt: now,
  };

  if (payload.profileImagePath !== undefined) {
    doc.profileImagePath = payload.profileImagePath;
  }
  if (payload.clinicAffiliation !== undefined) {
    doc.clinicAffiliation = payload.clinicAffiliation;
  }

  try {
    const result = await collection.insertOne(doc as DoctorProfile);
    return { _id: result.insertedId, ...doc };
  } catch (error) {
    return handleDuplicateKeyError(error);
  }
};

export const getMyDoctorProfile = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<DoctorProfile> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");
  const profile = await getDoctorProfileCollection(db).findOne({ userId });

  if (!profile) {
    throw new DoctorServiceError(404, "NOT_FOUND", "Doctor profile not found.");
  }

  return profile;
};

export const updateMyDoctorProfile = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: DoctorProfileUpdatePayload,
  actorRole: UserRole,
): Promise<DoctorProfile> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");
  const collection = getDoctorProfileCollection(db);
  const isApplicant = actorRole === "user";

  const existing = await collection.findOne({ userId });
  if (!existing) {
    throw new DoctorServiceError(404, "NOT_FOUND", "Doctor profile not found.");
  }
  if (isApplicant && existing.applicationStatus !== "pending") {
    throw new DoctorServiceError(
      403,
      "FORBIDDEN",
      "Doctor profile can only be updated while the application is pending.",
    );
  }

  if (payload.department !== undefined) {
    await assertActiveDepartment(db, payload.department, "Invalid doctor profile payload.");
  }

  const updateFields: Partial<DoctorProfile> = {
    updatedAt: new Date(),
  };

  if (payload.department !== undefined) updateFields.department = payload.department;
  if (payload.specialtyTitle !== undefined) updateFields.specialtyTitle = payload.specialtyTitle;
  if (payload.qualifications !== undefined) updateFields.qualifications = payload.qualifications;
  if (payload.yearsOfExperience !== undefined) {
    updateFields.yearsOfExperience = payload.yearsOfExperience;
  }
  if (payload.professionalDescription !== undefined) {
    updateFields.professionalDescription = payload.professionalDescription;
  }
  if (payload.consultationFeeBDT !== undefined) {
    updateFields.consultationFeeBDT = payload.consultationFeeBDT;
  }
  if (payload.medicalLicenseNumber !== undefined) {
    updateFields.medicalLicenseNumber = payload.medicalLicenseNumber;
  }
  if (payload.medicalLicenseUrl !== undefined) {
    updateFields.medicalLicenseUrl = payload.medicalLicenseUrl;
  }
  if (payload.profileImagePath !== undefined) updateFields.profileImagePath = payload.profileImagePath;
  if (payload.city !== undefined) updateFields.city = payload.city;
  if (payload.clinicAffiliation !== undefined) {
    updateFields.clinicAffiliation = payload.clinicAffiliation;
  }

  // Completion is always recalculated from the resulting profile data.
  updateFields.profileCompleted = isDoctorProfileComplete({
    ...existing,
    ...updateFields,
  });

  try {
    // Applicants may only update while pending; keep the status guard in the
    // write filter so a concurrent admin decision cannot be bypassed.
    const updateFilter: Filter<DoctorProfile> = isApplicant
      ? { userId, applicationStatus: "pending" }
      : { userId };

    const updated = await collection.findOneAndUpdate(
      updateFilter,
      { $set: updateFields },
      { returnDocument: "after" },
    );

    if (!updated) {
      if (isApplicant) {
        const existing = await collection.findOne(
          { userId },
          { projection: { _id: 1 } },
        );
        if (existing) {
          throw new DoctorServiceError(
            403,
            "FORBIDDEN",
            "Doctor profile can only be updated while the application is pending.",
          );
        }
      }
      throw new DoctorServiceError(404, "NOT_FOUND", "Doctor profile not found.");
    }

    return updated;
  } catch (error) {
    if (error instanceof DoctorServiceError) throw error;
    return handleDuplicateKeyError(error);
  }
};

export const listPublicDoctors = async (
  db: Db,
  query: DoctorListQuery,
): Promise<PublicDoctorListResult> => {
  const collection = getDoctorProfileCollection(db);

  if (query.department) {
    await assertActiveDepartment(db, query.department, "Invalid doctor list query.");
  }

  const filter: Filter<DoctorProfile> = {
    applicationStatus: "approved",
    accountStatus: "active",
    profileCompleted: true,
  };
  const andClauses: Filter<DoctorProfile>[] = [];

  if (query.department) {
    filter.department = query.department as DoctorDepartment;
  }
  if (query.city) {
    // Location-based filtering uses existing profile fields (city; "location" is accepted as an alias by validation).
    filter.city = { $regex: `^${escapeRegex(query.city)}$`, $options: "i" };
  }
  if (query.specialty) {
    andClauses.push({
      specialtyTitle: { $regex: escapeRegex(query.specialty), $options: "i" },
    });
  }
  if (query.minFee !== undefined || query.maxFee !== undefined) {
    const feeFilter: { $gte?: number; $lte?: number } = {};
    if (query.minFee !== undefined) feeFilter.$gte = query.minFee;
    if (query.maxFee !== undefined) feeFilter.$lte = query.maxFee;
    filter.consultationFeeBDT = feeFilter;
  }
  if (query.verified !== undefined) {
    filter.isVerifiedBadge = query.verified;
  }
  if (query.search) {
    const searchRegex = { $regex: escapeRegex(query.search), $options: "i" };
    const matchingUsers = await db
      .collection<BetterAuthUserNameRecord>(BETTER_AUTH_USER_COLLECTION)
      .find({ name: searchRegex }, { projection: { _id: 1 } })
      .toArray();
    const matchedUserIds = matchingUsers
      .map((user) => user._id)
      .filter((id): id is ObjectId => id instanceof ObjectId);

    const searchOr: Filter<DoctorProfile>[] = [{ specialtyTitle: searchRegex }];
    if (matchedUserIds.length > 0) {
      searchOr.push({ userId: { $in: matchedUserIds } });
    }
    andClauses.push({ $or: searchOr });
  }

  if (andClauses.length > 0) {
    filter.$and = andClauses;
  }

  const skip = (query.page - 1) * query.limit;
  const sort = getSort(query.sort);

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, { projection: PUBLIC_DOCTOR_LIST_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const doctorDocs = docs as unknown as Array<
    DoctorPublicProfile & { userId?: ObjectId }
  >;
  const nameByUserId = await resolveDoctorNamesByUserIds(
    db,
    doctorDocs
      .map((doc) => doc.userId)
      .filter((id): id is ObjectId => id instanceof ObjectId),
  );

  const data: DoctorPublicListItem[] = doctorDocs.map((doc) => {
    const { userId, ...publicProfile } = doc;
    return {
      ...publicProfile,
      name:
        userId instanceof ObjectId
          ? (nameByUserId.get(userId.toString()) ?? null)
          : null,
    };
  });

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    data,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
};

/**
 * Public doctor details for the Doctor Details Page.
 *
 * Only approved, active and profile-completed profiles are publicly visible;
 * pending, rejected, suspended or incomplete profiles return the same 404 as a
 * missing id so their existence is never disclosed. The projection reuses the
 * public listing shape, which excludes the linked user id, license number,
 * license document URL and admin review metadata.
 */
export const getPublicDoctorById = async (
  db: Db,
  doctorId: ObjectId,
): Promise<DoctorPublicListItem & DoctorRatingSummary> => {
  const doc = await getDoctorProfileCollection(db).findOne(
    {
      _id: doctorId,
      applicationStatus: "approved",
      accountStatus: "active",
      profileCompleted: true,
    },
    { projection: PUBLIC_DOCTOR_LIST_PROJECTION },
  );

  if (!doc) {
    throw new DoctorServiceError(404, "NOT_FOUND", "Doctor not found.");
  }

  const doctor = doc as unknown as DoctorPublicProfile & {
    userId?: ObjectId;
  };
  const { userId, ...publicProfile } = doctor;
  const nameByUserId = await resolveDoctorNamesByUserIds(
    db,
    userId instanceof ObjectId ? [userId] : [],
  );
  const ratingSummary = await getDoctorRatingSummary(db, doctorId);

  return {
    ...publicProfile,
    name:
      userId instanceof ObjectId
        ? (nameByUserId.get(userId.toString()) ?? null)
        : null,
    ...ratingSummary,
  };
};
