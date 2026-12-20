import { ObjectId, type Db, type Filter, type Sort } from "mongodb";
import type { DoctorProfile } from "../doctor/doctor.interface.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type {
  AdminDoctorAccountSummary,
  AdminDoctorVerificationDetail,
  AdminDoctorVerificationListItem,
  AdminDoctorVerificationListResult,
} from "./admin.interface.ts";
import { getBetterAuthUserCollection } from "./admin.model.ts";
import type { AdminDoctorListQuery } from "./admin.validation.ts";

export type AdminServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export class AdminServiceError extends Error {
  statusCode: number;
  code: AdminServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: AdminServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "AdminServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const PENDING_DOCTOR_PROJECTION = {
  userId: 1,
  department: 1,
  specialtyTitle: 1,
  medicalLicenseNumber: 1,
  consultationFeeBDT: 1,
  clinicAffiliation: 1,
  city: 1,
  profileCompleted: 1,
  applicationStatus: 1,
  createdAt: 1,
} as const;

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toNullableString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const toNullableRole = (value: unknown): string | null => {
  if (typeof value === "string") return toNullableString(value);
  if (Array.isArray(value)) {
    const roles = value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    return roles.length > 0 ? roles.join(",") : null;
  }
  return null;
};

type JoinedUser = {
  name: string | null;
  email: string | null;
  profileImage: string | null;
};

const resolveUsersByIds = async (
  db: Db,
  userIds: ObjectId[],
): Promise<Map<string, JoinedUser>> => {
  const uniqueIds = Array.from(
    new Map(userIds.map((id) => [id.toString(), id])).values(),
  );
  const usersById = new Map<string, JoinedUser>();

  if (uniqueIds.length === 0) return usersById;

  const users = await getBetterAuthUserCollection(db)
    .find(
      { _id: { $in: uniqueIds } },
      { projection: { _id: 1, name: 1, email: 1, image: 1 } },
    )
    .toArray();

  for (const user of users) {
    usersById.set(user._id.toString(), {
      name: toNullableString(user.name),
      email: toNullableString(user.email),
      profileImage: toNullableString(user.image),
    });
  }

  // Keep explicit nulls for missing users so the response shape is stable.
  for (const id of uniqueIds) {
    const key = id.toString();
    if (!usersById.has(key)) {
      usersById.set(key, { name: null, email: null, profileImage: null });
    }
  }

  return usersById;
};

/**
 * Lists doctor applications awaiting admin verification, newest first.
 *
 * Search matches the Better Auth user's name/email and the doctor's medical
 * license number. Pagination is applied to the doctor_profiles collection
 * before the user join so totals and pages reflect applications, not users.
 */
export const listPendingDoctorApplications = async (
  db: Db,
  query: AdminDoctorListQuery,
): Promise<AdminDoctorVerificationListResult> => {
  const collection = getDoctorProfileCollection(db);
  const filter: Filter<DoctorProfile> = { applicationStatus: "pending" };

  if (query.search) {
    const searchRegex = { $regex: escapeRegex(query.search), $options: "i" };

    const matchingUsers = await getBetterAuthUserCollection(db)
      .find(
        { $or: [{ name: searchRegex }, { email: searchRegex }] },
        { projection: { _id: 1 } },
      )
      .toArray();
    const matchedUserIds = matchingUsers
      .map((user) => user._id)
      .filter((id): id is ObjectId => id instanceof ObjectId);

    const searchConditions: Filter<DoctorProfile>[] = [
      { medicalLicenseNumber: searchRegex },
    ];
    if (matchedUserIds.length > 0) {
      searchConditions.push({ userId: { $in: matchedUserIds } });
    }

    filter.$or = searchConditions;
  }

  const skip = (query.page - 1) * query.limit;
  const sort: Sort = { createdAt: -1, _id: -1 };

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, { projection: PENDING_DOCTOR_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const usersById = await resolveUsersByIds(
    db,
    docs
      .map((doc) => doc.userId)
      .filter((id): id is ObjectId => id instanceof ObjectId),
  );

  const data: AdminDoctorVerificationListItem[] = docs.map((doc) => {
    const user = usersById.get(doc.userId.toString());

    return {
      _id: doc._id,
      userId: doc.userId,
      name: user?.name ?? null,
      email: user?.email ?? null,
      profileImage: user?.profileImage ?? null,
      department: doc.department,
      specialtyTitle: doc.specialtyTitle,
      medicalLicenseNumber: doc.medicalLicenseNumber,
      consultationFeeBDT: doc.consultationFeeBDT,
      clinicAffiliation: doc.clinicAffiliation ?? null,
      city: doc.city,
      profileCompleted: doc.profileCompleted,
      applicationStatus: doc.applicationStatus,
      createdAt: doc.createdAt,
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
 * Loads a single doctor application by profile id and joins the linked Better
 * Auth user. Only non-sensitive account fields (role, ban status, email
 * verification) are projected; passwords, sessions, and tokens live in other
 * collections and are never queried here.
 */
export const getDoctorApplicationById = async (
  db: Db,
  doctorId: ObjectId,
): Promise<AdminDoctorVerificationDetail> => {
  const profile = await getDoctorProfileCollection(db).findOne({
    _id: doctorId,
  });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  const user = await getBetterAuthUserCollection(db).findOne(
    { _id: profile.userId },
    {
      projection: {
        _id: 1,
        name: 1,
        email: 1,
        image: 1,
        role: 1,
        banned: 1,
        emailVerified: 1,
      },
    },
  );

  const account: AdminDoctorAccountSummary = user
    ? {
        role: toNullableRole(user.role),
        status: user.banned === true ? "banned" : "active",
        emailVerified:
          typeof user.emailVerified === "boolean" ? user.emailVerified : null,
      }
    : { role: null, status: "unknown", emailVerified: null };

  return {
    _id: profile._id,
    userId: profile.userId,
    name: toNullableString(user?.name),
    email: toNullableString(user?.email),
    profileImage: toNullableString(user?.image),
    account,
    department: profile.department,
    specialtyTitle: profile.specialtyTitle,
    qualifications: profile.qualifications ?? [],
    yearsOfExperience: profile.yearsOfExperience,
    professionalDescription: profile.professionalDescription,
    consultationFeeBDT: profile.consultationFeeBDT,
    medicalLicenseNumber: profile.medicalLicenseNumber,
    profileImagePath: toNullableString(profile.profileImagePath),
    city: profile.city,
    clinicAffiliation: toNullableString(profile.clinicAffiliation),
    profileCompleted: profile.profileCompleted,
    applicationStatus: profile.applicationStatus,
    isVerifiedBadge: profile.isVerifiedBadge,
    accountStatus: profile.accountStatus,
    licenseDocumentRef: toNullableString(profile.licenseDocumentRef),
    adminReview: profile.adminReview ?? null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
};
