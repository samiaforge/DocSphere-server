import { ObjectId, type Db, type Filter, type Sort } from "mongodb";
import type {
  DoctorDepartment,
  DoctorProfile,
  DoctorPublicProfile,
} from "./doctor.interface.ts";
import { getDoctorProfileCollection } from "./doctor.model.ts";
import type {
  DoctorListQuery,
  DoctorProfileCreatePayload,
  DoctorProfileUpdatePayload,
} from "./doctor.validation.ts";

export type ServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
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
  data: DoctorPublicProfile[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}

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

const toObjectId = (value: string | ObjectId, fieldName: string): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw new DoctorServiceError(400, "VALIDATION_ERROR", `Invalid ${fieldName}.`);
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
  const now = new Date();

  const doc: Omit<DoctorProfile, "_id"> = {
    userId,
    department: payload.department,
    specialtyTitle: payload.specialtyTitle,
    qualifications: payload.qualifications,
    yearsOfExperience: payload.yearsOfExperience,
    professionalDescription: payload.professionalDescription,
    consultationFeeBDT: payload.consultationFeeBDT,
    medicalLicenseNumber: payload.medicalLicenseNumber,
    city: payload.city,
    // Server-controlled defaults (never client-controlled).
    profileCompleted: false,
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

export const updateMyDoctorProfile = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: DoctorProfileUpdatePayload,
): Promise<DoctorProfile> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");
  const collection = getDoctorProfileCollection(db);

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
  if (payload.profileImagePath !== undefined) updateFields.profileImagePath = payload.profileImagePath;
  if (payload.city !== undefined) updateFields.city = payload.city;
  if (payload.clinicAffiliation !== undefined) {
    updateFields.clinicAffiliation = payload.clinicAffiliation;
  }

  try {
    const updated = await collection.findOneAndUpdate(
      { userId },
      { $set: updateFields },
      { returnDocument: "after" },
    );

    if (!updated) {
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

  const filter: Filter<DoctorProfile> = {
    applicationStatus: "approved",
    accountStatus: "active",
    profileCompleted: true,
  };

  if (query.department) {
    filter.department = query.department as DoctorDepartment;
  }
  if (query.city) {
    filter.city = { $regex: `^${escapeRegex(query.city)}$`, $options: "i" };
  }
  if (query.specialty) {
    filter.specialtyTitle = { $regex: escapeRegex(query.specialty), $options: "i" };
  }

  const skip = (query.page - 1) * query.limit;
  const sort = getSort(query.sort);

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, { projection: PUBLIC_DOCTOR_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    data: docs as unknown as DoctorPublicProfile[],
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
