import {
  ObjectId,
  type Db,
  type Filter,
  type Sort,
  type UpdateFilter,
  type WithId,
} from "mongodb";
import { getAppointmentCollection } from "../appointments/appointment.model.ts";
import type { DoctorProfile } from "../doctor/doctor.interface.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type {
  AdminDoctorAccountSummary,
  AdminDoctorVerificationDetail,
  AdminDoctorVerificationListItem,
  AdminDoctorVerificationListResult,
  AdminUserListItem,
  AdminUserListResult,
} from "./admin.interface.ts";
import { getBetterAuthUserCollection } from "./admin.model.ts";
import type { BetterAuthUserRecord } from "./admin.model.ts";
import type {
  AdminDoctorApprovePayload,
  AdminDoctorListQuery,
  AdminDoctorRejectPayload,
  AdminDoctorVerificationPayload,
  AdminUserListQuery,
  AdminUserUpdatePayload,
} from "./admin.validation.ts";

export type AdminServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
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

const DOCTOR_LIST_PROJECTION = {
  userId: 1,
  profileImagePath: 1,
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

const toObjectId = (
  value: string | ObjectId,
  fieldName: string,
): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    return new ObjectId(value);
  }
  throw new AdminServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

const roleTokens = (value: unknown): string[] => {
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim().toLowerCase());
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => roleTokens(item));
  }
  return [];
};

/**
 * A Better Auth user id as it can appear in stored documents: doctor profiles
 * keep it as an ObjectId, while the Better Auth `user` collection may hold the
 * same id as an ObjectId or as its 24-char hex string.
 */
type LinkedUserId = ObjectId | string;

/**
 * Every BSON representation a linked Better Auth user id may have. Matching
 * all of them keeps `doctor_profiles.userId` linked to `user._id` even when the
 * two collections were written with different id representations.
 */
const linkedUserIdValues = (userId: LinkedUserId): LinkedUserId[] => {
  if (userId instanceof ObjectId) {
    return [userId, userId.toHexString()];
  }

  const value = userId.trim();
  return /^[0-9a-fA-F]{24}$/.test(value)
    ? [value, new ObjectId(value)]
    : [value];
};

const linkedUserIdFilter = (
  userId: LinkedUserId,
): Filter<BetterAuthUserRecord> => ({
  _id: { $in: linkedUserIdValues(userId) },
});

/**
 * Only display/profile fields are projected for the user directory.
 * Password hashes, accounts, sessions, and tokens are never read.
 */
const USER_SAFE_PROJECTION = {
  _id: 1,
  name: 1,
  email: 1,
  image: 1,
  role: 1,
  banned: 1,
  phone: 1,
  phoneNumber: 1,
  bio: 1,
  createdAt: 1,
} as const;

type NormalizedUserRole = "user" | "operator" | "admin";

/**
 * Better Auth stores roles as a single value, a comma-separated string, or an
 * array. Resolve the highest supported role, defaulting to `user`.
 */
const normalizeUserRole = (value: unknown): NormalizedUserRole => {
  let highest: NormalizedUserRole = "user";

  for (const token of roleTokens(value)) {
    if (token === "admin") return "admin";
    if (token === "operator") highest = "operator";
  }

  return highest;
};

const toUserStatus = (banned: unknown): "active" | "inactive" =>
  banned === true ? "inactive" : "active";

const toAdminUserListItem = (
  user: WithId<BetterAuthUserRecord>,
  fallbackPhone?: string | null,
): AdminUserListItem => ({
  _id: user._id.toString(),
  name: toNullableString(user.name) ?? "",
  email: toNullableString(user.email) ?? "",
  image: toNullableString(user.image),
  role: normalizeUserRole(user.role),
  status: toUserStatus(user.banned),
  phone:
    toNullableString(user.phone) ??
    toNullableString(user.phoneNumber) ??
    fallbackPhone ??
    null,
  bio: toNullableString(user.bio),
  createdAt: user.createdAt instanceof Date ? user.createdAt : null,
});

/**
 * Registration does not persist a phone number on the Better Auth `user`
 * document; patients supply `patientPhoneNumber` when booking an appointment.
 * Resolve the most recent non-empty phone number per `patientUserId` so the
 * admin user directory can show each patient's stored contact number.
 */
const resolvePatientPhoneNumbers = async (
  db: Db,
  userIds: LinkedUserId[],
): Promise<Map<string, string>> => {
  const phonesByUserId = new Map<string, string>();

  const appointmentUserIds = Array.from(
    new Map(userIds.map((id) => [id.toString(), id])).values(),
  )
    .flatMap(linkedUserIdValues)
    .filter((id): id is ObjectId => id instanceof ObjectId);

  if (appointmentUserIds.length === 0) return phonesByUserId;

  const appointments = await getAppointmentCollection(db)
    .find(
      { patientUserId: { $in: appointmentUserIds } },
      { projection: { patientUserId: 1, patientPhoneNumber: 1, createdAt: 1 } },
    )
    .sort({ createdAt: -1, _id: -1 })
    .toArray();

  for (const appointment of appointments) {
    const userId = appointment.patientUserId.toString();
    if (phonesByUserId.has(userId)) continue;

    const phone = toNullableString(appointment.patientPhoneNumber);
    if (phone) phonesByUserId.set(userId, phone);
  }

  return phonesByUserId;
};

/**
 * Promotes the linked Better Auth account to `operator`, the role that grants
 * doctor capabilities. An existing `admin` role is never downgraded.
 */
const promoteUserToOperator = async (
  db: Db,
  userId: LinkedUserId,
): Promise<void> => {
  const users = getBetterAuthUserCollection(db);
  const user = await users.findOne(linkedUserIdFilter(userId), {
    projection: { _id: 1, role: 1 },
  });
  if (!user) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Linked user account not found.",
    );
  }

  // Never downgrade an admin (including comma-separated/array role values).
  if (roleTokens(user.role).includes("admin")) return;

  await users.updateOne(
    { ...linkedUserIdFilter(userId), role: { $ne: "admin" } },
    { $set: { role: "operator" } },
  );

  // Confirm the write is visible before reporting success. An update can match
  // while a concurrent write keeps the old role, and an approved application
  // must never be left without a promoted account.
  const promoted = await users.findOne(linkedUserIdFilter(userId), {
    projection: { _id: 1, role: 1 },
  });
  if (!promoted) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Linked user account not found.",
    );
  }

  const roles = roleTokens(promoted.role);
  if (roles.includes("operator") || roles.includes("admin")) return;

  throw new AdminServiceError(
    500,
    "INTERNAL_ERROR",
    "Failed to update the doctor's account role.",
  );
};

/**
 * Best-effort compensation for the two writes involved in approval (doctor
 * profile + Better Auth role), since this project does not use transactions.
 * Only the exact approval written by this request is rolled back.
 */
const rollbackApproval = async (
  db: Db,
  doctorId: ObjectId,
  previous: WithId<DoctorProfile>,
  reviewedAt: Date,
): Promise<boolean> => {
  const setFields: Partial<DoctorProfile> = {
    applicationStatus: previous.applicationStatus,
    updatedAt: previous.updatedAt,
  };
  const update: UpdateFilter<DoctorProfile> = { $set: setFields };

  if (previous.adminReview !== undefined) {
    setFields.adminReview = previous.adminReview;
  } else {
    update.$unset = { adminReview: "" };
  }

  const result = await getDoctorProfileCollection(db).updateOne(
    {
      _id: doctorId,
      applicationStatus: "approved",
      "adminReview.reviewedAt": reviewedAt,
    },
    update,
  );

  return result.matchedCount === 1;
};

type JoinedUser = {
  name: string | null;
  email: string | null;
  profileImage: string | null;
};

const resolveUsersByIds = async (
  db: Db,
  userIds: LinkedUserId[],
): Promise<Map<string, JoinedUser>> => {
  const uniqueIds = Array.from(
    new Map(userIds.map((id) => [id.toString(), id])).values(),
  );
  const usersById = new Map<string, JoinedUser>();

  if (uniqueIds.length === 0) return usersById;

  const users = await getBetterAuthUserCollection(db)
    .find(
      { _id: { $in: uniqueIds.flatMap(linkedUserIdValues) } },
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
 * Lists doctor applications across all verification statuses (pending,
 * approved and rejected), newest first.
 *
 * Search matches the Better Auth user's name/email and the doctor's medical
 * license number. Pagination is applied to the doctor_profiles collection
 * before the user join so totals and pages reflect applications, not users.
 */
export const listDoctorApplications = async (
  db: Db,
  query: AdminDoctorListQuery,
): Promise<AdminDoctorVerificationListResult> => {
  const collection = getDoctorProfileCollection(db);
  const filter: Filter<DoctorProfile> = {
    applicationStatus: { $in: ["pending", "approved", "rejected"] },
  };

  if (query.search) {
    const searchRegex = { $regex: escapeRegex(query.search), $options: "i" };

    const matchingUsers = await getBetterAuthUserCollection(db)
      .find(
        { $or: [{ name: searchRegex }, { email: searchRegex }] },
        { projection: { _id: 1 } },
      )
      .toArray();
    const matchedUserIds = matchingUsers
      .flatMap((user) => linkedUserIdValues(user._id))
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
      .find(filter, { projection: DOCTOR_LIST_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const usersById = await resolveUsersByIds(
    db,
    docs
      .map((doc) => doc.userId as LinkedUserId)
      .filter((id) => id instanceof ObjectId || typeof id === "string"),
  );

  const data: AdminDoctorVerificationListItem[] = docs.map((doc) => {
    const user = usersById.get(doc.userId.toString());

    return {
      _id: doc._id,
      userId: doc.userId,
      name: user?.name ?? null,
      email: user?.email ?? null,
      profileImage: user?.profileImage ?? null,
      profileImagePath: toNullableString(doc.profileImagePath),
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
    linkedUserIdFilter(profile.userId),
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
    medicalLicenseUrl: toNullableString(profile.medicalLicenseUrl),
    licenseDocumentRef: toNullableString(profile.licenseDocumentRef),
    adminReview: profile.adminReview ?? null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
};

/**
 * Approves a pending, completed doctor application and promotes the linked
 * Better Auth user to `operator`.
 *
 * The doctor write is conditional on `applicationStatus: "pending"` and
 * `profileCompleted: true`, so concurrent/duplicate requests cannot approve
 * twice. Because MongoDB transactions are not used, a failed role update is
 * compensated by restoring the previous doctor document state.
 */
export const approveDoctorApplication = async (
  db: Db,
  doctorId: ObjectId,
  adminUserId: string | ObjectId,
  payload: AdminDoctorApprovePayload,
): Promise<AdminDoctorVerificationDetail> => {
  const reviewedByUserId = toObjectId(adminUserId, "authenticated user id");
  const collection = getDoctorProfileCollection(db);

  const profile = await collection.findOne({ _id: doctorId });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  if (profile.applicationStatus !== "pending") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      profile.applicationStatus === "approved"
        ? "Doctor application has already been approved."
        : profile.applicationStatus === "rejected"
          ? "Doctor application has already been rejected."
          : "Only pending doctor applications can be approved.",
    );
  }

  if (!profile.profileCompleted) {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Doctor application cannot be approved until the profile is complete.",
    );
  }

  const users = getBetterAuthUserCollection(db);
  const user = await users.findOne(linkedUserIdFilter(profile.userId), {
    projection: { _id: 1 },
  });
  if (!user) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Linked user account not found.",
    );
  }

  const reviewedAt = new Date();
  const adminReview = {
    reviewedByUserId,
    reviewedAt,
    ...(payload.reviewNote ? { reviewNote: payload.reviewNote } : {}),
  };

  const approved = await collection.findOneAndUpdate(
    {
      _id: doctorId,
      applicationStatus: "pending",
      profileCompleted: true,
    },
    {
      $set: {
        applicationStatus: "approved",
        adminReview,
        updatedAt: reviewedAt,
      },
    },
    { returnDocument: "after" },
  );

  if (!approved) {
    // A concurrent request changed the document between the read and write.
    const current = await collection.findOne(
      { _id: doctorId },
      { projection: { applicationStatus: 1 } },
    );
    if (!current) {
      throw new AdminServiceError(
        404,
        "NOT_FOUND",
        "Doctor application not found.",
      );
    }
    throw new AdminServiceError(
      409,
      "CONFLICT",
      current.applicationStatus === "approved"
        ? "Doctor application has already been approved."
        : "Only pending, completed doctor applications can be approved.",
    );
  }

  try {
    await promoteUserToOperator(db, profile.userId);
  } catch (error) {
    const rolledBack = await rollbackApproval(
      db,
      doctorId,
      profile,
      reviewedAt,
    ).catch((rollbackError) => {
      console.error("Failed to roll back doctor approval:", rollbackError);
      return false;
    });

    if (!rolledBack) {
      console.error("Doctor approval partially applied:", error);
      throw new AdminServiceError(
        500,
        "INTERNAL_ERROR",
        "Approval could not be completed safely. Please review the doctor application before retrying.",
      );
    }

    if (error instanceof AdminServiceError) throw error;
    throw new AdminServiceError(
      500,
      "INTERNAL_ERROR",
      "Failed to update the doctor's account role. Approval was rolled back.",
    );
  }

  return getDoctorApplicationById(db, doctorId);
};

/**
 * Suspends an approved, active doctor account.
 *
 * Only the doctor profile's `accountStatus` and `updatedAt` are changed; the
 * linked Better Auth user is intentionally left untouched (no role change or
 * ban). The conditional update on `applicationStatus: "approved"` and
 * `accountStatus: "active"` makes duplicate/concurrent suspensions safe
 * without transactions.
 */
export const suspendDoctor = async (
  db: Db,
  doctorId: ObjectId,
): Promise<AdminDoctorVerificationDetail> => {
  const collection = getDoctorProfileCollection(db);

  const profile = await collection.findOne({ _id: doctorId });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  if (profile.applicationStatus !== "approved") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Only approved doctor accounts can be suspended.",
    );
  }

  if (profile.accountStatus !== "active") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Doctor account is already inactive.",
    );
  }

  const suspendedAt = new Date();
  const suspended = await collection.findOneAndUpdate(
    {
      _id: doctorId,
      applicationStatus: "approved",
      accountStatus: "active",
    },
    {
      $set: {
        accountStatus: "inactive",
        updatedAt: suspendedAt,
      },
    },
    { returnDocument: "after" },
  );

  if (!suspended) {
    // A concurrent request changed the document between the read and write.
    const current = await collection.findOne(
      { _id: doctorId },
      { projection: { applicationStatus: 1, accountStatus: 1 } },
    );
    if (!current) {
      throw new AdminServiceError(
        404,
        "NOT_FOUND",
        "Doctor application not found.",
      );
    }
    throw new AdminServiceError(
      409,
      "CONFLICT",
      current.accountStatus !== "active"
        ? "Doctor account is already inactive."
        : "Only approved doctor accounts can be suspended.",
    );
  }

  return getDoctorApplicationById(db, doctorId);
};

/**
 * Reactivates an approved, inactive doctor account.
 *
 * Only the doctor profile's `accountStatus` and `updatedAt` are changed; the
 * linked Better Auth user is intentionally left untouched (no role change or
 * unban). The conditional update on `applicationStatus: "approved"` and
 * `accountStatus: "inactive"` makes duplicate/concurrent reactivations safe
 * without transactions.
 */
export const reactivateDoctor = async (
  db: Db,
  doctorId: ObjectId,
): Promise<AdminDoctorVerificationDetail> => {
  const collection = getDoctorProfileCollection(db);

  const profile = await collection.findOne({ _id: doctorId });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  if (profile.applicationStatus !== "approved") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Only approved doctor accounts can be reactivated.",
    );
  }

  if (profile.accountStatus !== "inactive") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Doctor account is already active.",
    );
  }

  const reactivatedAt = new Date();
  const reactivated = await collection.findOneAndUpdate(
    {
      _id: doctorId,
      applicationStatus: "approved",
      accountStatus: "inactive",
    },
    {
      $set: {
        accountStatus: "active",
        updatedAt: reactivatedAt,
      },
    },
    { returnDocument: "after" },
  );

  if (!reactivated) {
    // A concurrent request changed the document between the read and write.
    const current = await collection.findOne(
      { _id: doctorId },
      { projection: { applicationStatus: 1, accountStatus: 1 } },
    );
    if (!current) {
      throw new AdminServiceError(
        404,
        "NOT_FOUND",
        "Doctor application not found.",
      );
    }
    throw new AdminServiceError(
      409,
      "CONFLICT",
      current.accountStatus !== "inactive"
        ? "Doctor account is already active."
        : "Only approved doctor accounts can be reactivated.",
    );
  }

  return getDoctorApplicationById(db, doctorId);
};

/**
 * Updates an approved doctor's verified badge.
 *
 * Only `isVerifiedBadge` and `updatedAt` are changed on the doctor profile;
 * account/application status and the linked Better Auth user are untouched.
 * The conditional update on `applicationStatus: "approved"` prevents a badge
 * change if the application stops being approved concurrently.
 */
export const updateDoctorVerificationBadge = async (
  db: Db,
  doctorId: ObjectId,
  payload: AdminDoctorVerificationPayload,
): Promise<AdminDoctorVerificationDetail> => {
  const collection = getDoctorProfileCollection(db);

  const profile = await collection.findOne({ _id: doctorId });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  if (profile.applicationStatus !== "approved") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Verification badge can only be changed for approved doctor applications.",
    );
  }

  const updatedAt = new Date();
  const updated = await collection.findOneAndUpdate(
    { _id: doctorId, applicationStatus: "approved" },
    {
      $set: {
        isVerifiedBadge: payload.isVerifiedBadge,
        updatedAt,
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    // A concurrent request changed the document between the read and write.
    const current = await collection.findOne(
      { _id: doctorId },
      { projection: { applicationStatus: 1 } },
    );
    if (!current) {
      throw new AdminServiceError(
        404,
        "NOT_FOUND",
        "Doctor application not found.",
      );
    }
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "Verification badge can only be changed for approved doctor applications.",
    );
  }

  return getDoctorApplicationById(db, doctorId);
};

/**
 * Rejects a pending doctor application with a required admin review note.
 *
 * The Better Auth user is intentionally left untouched: rejection never
 * changes roles. The conditional update on `applicationStatus: "pending"`
 * makes duplicate/concurrent decisions safe without transactions.
 */
export const rejectDoctorApplication = async (
  db: Db,
  doctorId: ObjectId,
  adminUserId: string | ObjectId,
  payload: AdminDoctorRejectPayload,
): Promise<AdminDoctorVerificationDetail> => {
  const reviewedByUserId = toObjectId(adminUserId, "authenticated user id");
  const collection = getDoctorProfileCollection(db);

  const profile = await collection.findOne({ _id: doctorId });
  if (!profile) {
    throw new AdminServiceError(
      404,
      "NOT_FOUND",
      "Doctor application not found.",
    );
  }

  if (profile.applicationStatus !== "pending") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      profile.applicationStatus === "approved"
        ? "Doctor application has already been approved."
        : profile.applicationStatus === "rejected"
          ? "Doctor application has already been rejected."
          : "Only pending doctor applications can be rejected.",
    );
  }

  const reviewedAt = new Date();
  const adminReview = {
    reviewedByUserId,
    reviewedAt,
    reviewNote: payload.reviewNote,
  };

  const rejected = await collection.findOneAndUpdate(
    { _id: doctorId, applicationStatus: "pending" },
    {
      $set: {
        applicationStatus: "rejected",
        adminReview,
        updatedAt: reviewedAt,
      },
    },
    { returnDocument: "after" },
  );

  if (!rejected) {
    // A concurrent request changed the document between the read and write.
    const current = await collection.findOne(
      { _id: doctorId },
      { projection: { applicationStatus: 1 } },
    );
    if (!current) {
      throw new AdminServiceError(
        404,
        "NOT_FOUND",
        "Doctor application not found.",
      );
    }
    throw new AdminServiceError(
      409,
      "CONFLICT",
      current.applicationStatus === "rejected"
        ? "Doctor application has already been rejected."
        : current.applicationStatus === "approved"
          ? "Doctor application has already been approved."
          : "Only pending doctor applications can be rejected.",
    );
  }

  return getDoctorApplicationById(db, doctorId);
};

/**
 * Finds the doctor profile linked to a Better Auth user id, accepting both
 * ObjectId and 24-char hex string representations of the id.
 */
const findDoctorProfileByUserId = async (
  db: Db,
  userId: LinkedUserId,
): Promise<WithId<DoctorProfile> | null> => {
  const doctorUserIds = linkedUserIdValues(userId).filter(
    (id): id is ObjectId => id instanceof ObjectId,
  );
  if (doctorUserIds.length === 0) return null;

  return getDoctorProfileCollection(db).findOne(
    { userId: { $in: doctorUserIds } },
    { projection: { applicationStatus: 1 } },
  );
};

/**
 * Lists Better Auth users for the admin user directory, newest first.
 *
 * Search matches name, email, or role. Pagination is applied to the `user`
 * collection itself. Only safe display/profile fields are projected, so
 * passwords, accounts, sessions, and tokens never leave the database.
 * Contact phone falls back to the patient's most recent
 * `appointments.patientPhoneNumber` when the user document has no phone.
 */
export const listUsers = async (
  db: Db,
  query: AdminUserListQuery,
): Promise<AdminUserListResult> => {
  const collection = getBetterAuthUserCollection(db);
  const filter: Filter<BetterAuthUserRecord> = {};

  if (query.search) {
    const searchRegex = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [
      { name: searchRegex },
      { email: searchRegex },
      { role: searchRegex },
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const sort: Sort = { createdAt: -1, _id: -1 };

  const [total, users] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, { projection: USER_SAFE_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const phonesByUserId = await resolvePatientPhoneNumbers(
    db,
    users.map((user) => user._id),
  );

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    data: users.map((user) =>
      toAdminUserListItem(user, phonesByUserId.get(user._id.toString())),
    ),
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
 * Updates a Better Auth user's role and/or account status.
 *
 * Safety rules:
 * - an admin cannot change their own role or disable their own account;
 * - `operator` is only assigned when the linked doctor profile is approved,
 *   preserving the existing approval/role-promotion flow;
 * - only `role`, `banned`/ban metadata, and `updatedAt` are written. Doctor
 *   profile documents are read for validation but never modified here.
 */
export const updateUser = async (
  db: Db,
  userId: ObjectId,
  adminUserId: string | ObjectId,
  payload: AdminUserUpdatePayload,
): Promise<AdminUserListItem> => {
  const users = getBetterAuthUserCollection(db);
  const user = await users.findOne(linkedUserIdFilter(userId), {
    projection: { _id: 1, role: 1, banned: 1 },
  });

  if (!user) {
    throw new AdminServiceError(404, "NOT_FOUND", "User not found.");
  }

  const adminId = adminUserId.toString();
  const isSelf =
    user._id.toString() === adminId || userId.toString() === adminId;
  const currentRole = normalizeUserRole(user.role);
  const currentStatus = toUserStatus(user.banned);

  if (isSelf && payload.role !== undefined && payload.role !== currentRole) {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "You cannot change your own role.",
    );
  }

  if (isSelf && payload.status === "inactive" && currentStatus === "active") {
    throw new AdminServiceError(
      409,
      "CONFLICT",
      "You cannot disable your own account.",
    );
  }

  if (payload.role === "operator") {
    const doctor = await findDoctorProfileByUserId(db, user._id);
    if (!doctor || doctor.applicationStatus !== "approved") {
      throw new AdminServiceError(
        409,
        "CONFLICT",
        "The operator role can only be assigned to a user with an approved doctor profile.",
      );
    }
  }

  const setFields: Partial<BetterAuthUserRecord> = { updatedAt: new Date() };
  const unsetFields: Partial<Record<keyof BetterAuthUserRecord, "">> = {};

  if (payload.role !== undefined) {
    setFields.role = payload.role;
  }

  if (payload.status !== undefined) {
    if (payload.status === "inactive") {
      setFields.banned = true;
      setFields.banReason = "Account disabled by an administrator.";
      unsetFields.banExpires = "";
    } else {
      setFields.banned = false;
      unsetFields.banReason = "";
      unsetFields.banExpires = "";
    }
  }

  const update: UpdateFilter<BetterAuthUserRecord> = { $set: setFields };
  if (Object.keys(unsetFields).length > 0) {
    update.$unset = unsetFields;
  }

  const updated = await users.findOneAndUpdate(
    { _id: user._id },
    update,
    { returnDocument: "after", projection: USER_SAFE_PROJECTION },
  );

  if (!updated) {
    // The user disappeared between the read and the write.
    throw new AdminServiceError(404, "NOT_FOUND", "User not found.");
  }

  return toAdminUserListItem(updated);
};
