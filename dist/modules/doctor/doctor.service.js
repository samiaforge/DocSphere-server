import { ObjectId } from "mongodb";
import { getDoctorProfileCollection } from "./doctor.model.js";
import { listActiveDepartmentNames } from "../department/department.service.js";
import { isDoctorProfileComplete, } from "./doctor.validation.js";
export class DoctorServiceError extends Error {
    statusCode;
    code;
    details;
    constructor(statusCode, code, message, details) {
        super(message);
        this.name = "DoctorServiceError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}
const BETTER_AUTH_USER_COLLECTION = "user";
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
};
const PUBLIC_DOCTOR_LIST_PROJECTION = {
    ...PUBLIC_DOCTOR_PROJECTION,
    userId: 1,
};
const toObjectId = (value, fieldName) => {
    if (value instanceof ObjectId)
        return value;
    if (typeof value === "string" && ObjectId.isValid(value)) {
        return new ObjectId(value);
    }
    throw new DoctorServiceError(400, "VALIDATION_ERROR", `Invalid ${fieldName}.`);
};
const assertActiveDepartment = async (db, department, message) => {
    const activeDepartments = await listActiveDepartmentNames(db);
    if (activeDepartments.includes(department))
        return;
    const detail = activeDepartments.length > 0
        ? `Field 'department' must be one of: ${activeDepartments.join(", ")}.`
        : "Field 'department' must reference an active department.";
    throw new DoctorServiceError(400, "VALIDATION_ERROR", message, [detail]);
};
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const getSort = (sort) => {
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
const resolveDoctorNamesByUserIds = async (db, userIds) => {
    const uniqueIds = Array.from(new Map(userIds.map((id) => [id.toString(), id])).values());
    const nameByUserId = new Map();
    if (uniqueIds.length === 0) {
        return nameByUserId;
    }
    const users = await db
        .collection(BETTER_AUTH_USER_COLLECTION)
        .find({ _id: { $in: uniqueIds } }, { projection: { _id: 1, name: 1 } })
        .toArray();
    for (const user of users) {
        nameByUserId.set(user._id.toString(), typeof user.name === "string" && user.name.trim().length > 0
            ? user.name
            : null);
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
const isMongoDuplicateKeyError = (error) => {
    return (typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000);
};
const handleDuplicateKeyError = (error) => {
    if (isMongoDuplicateKeyError(error)) {
        const keyPattern = error.keyPattern ?? {};
        if ("userId" in keyPattern) {
            throw new DoctorServiceError(409, "CONFLICT", "A doctor profile already exists for this user.");
        }
        if ("medicalLicenseNumber" in keyPattern) {
            throw new DoctorServiceError(409, "CONFLICT", "A doctor profile with this medical license number already exists.");
        }
        throw new DoctorServiceError(409, "CONFLICT", "Doctor profile already exists.");
    }
    throw error;
};
export const createDoctorProfile = async (db, authenticatedUserId, payload) => {
    const userId = toObjectId(authenticatedUserId, "authenticated user id");
    const collection = getDoctorProfileCollection(db);
    // Explicitly reject duplicate applications even if the unique index has not
    // been initialized yet. The unique index still guards concurrent requests.
    const existing = await collection.findOne({ userId }, { projection: { _id: 1 } });
    if (existing) {
        throw new DoctorServiceError(409, "CONFLICT", "A doctor profile already exists for this user.");
    }
    await assertActiveDepartment(db, payload.department, "Invalid doctor profile payload.");
    const now = new Date();
    const profileFields = {
        userId,
        department: payload.department,
        specialtyTitle: payload.specialtyTitle,
        qualifications: payload.qualifications,
        yearsOfExperience: payload.yearsOfExperience,
        professionalDescription: payload.professionalDescription,
        consultationFeeBDT: payload.consultationFeeBDT,
        medicalLicenseNumber: payload.medicalLicenseNumber,
        city: payload.city,
    };
    const doc = {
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
        const result = await collection.insertOne(doc);
        return { _id: result.insertedId, ...doc };
    }
    catch (error) {
        return handleDuplicateKeyError(error);
    }
};
export const updateMyDoctorProfile = async (db, authenticatedUserId, payload, actorRole) => {
    const userId = toObjectId(authenticatedUserId, "authenticated user id");
    const collection = getDoctorProfileCollection(db);
    const isApplicant = actorRole === "user";
    const existing = await collection.findOne({ userId });
    if (!existing) {
        throw new DoctorServiceError(404, "NOT_FOUND", "Doctor profile not found.");
    }
    if (isApplicant && existing.applicationStatus !== "pending") {
        throw new DoctorServiceError(403, "FORBIDDEN", "Doctor profile can only be updated while the application is pending.");
    }
    if (payload.department !== undefined) {
        await assertActiveDepartment(db, payload.department, "Invalid doctor profile payload.");
    }
    const updateFields = {
        updatedAt: new Date(),
    };
    if (payload.department !== undefined)
        updateFields.department = payload.department;
    if (payload.specialtyTitle !== undefined)
        updateFields.specialtyTitle = payload.specialtyTitle;
    if (payload.qualifications !== undefined)
        updateFields.qualifications = payload.qualifications;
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
    if (payload.profileImagePath !== undefined)
        updateFields.profileImagePath = payload.profileImagePath;
    if (payload.city !== undefined)
        updateFields.city = payload.city;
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
        const updateFilter = isApplicant
            ? { userId, applicationStatus: "pending" }
            : { userId };
        const updated = await collection.findOneAndUpdate(updateFilter, { $set: updateFields }, { returnDocument: "after" });
        if (!updated) {
            if (isApplicant) {
                const existing = await collection.findOne({ userId }, { projection: { _id: 1 } });
                if (existing) {
                    throw new DoctorServiceError(403, "FORBIDDEN", "Doctor profile can only be updated while the application is pending.");
                }
            }
            throw new DoctorServiceError(404, "NOT_FOUND", "Doctor profile not found.");
        }
        return updated;
    }
    catch (error) {
        if (error instanceof DoctorServiceError)
            throw error;
        return handleDuplicateKeyError(error);
    }
};
export const listPublicDoctors = async (db, query) => {
    const collection = getDoctorProfileCollection(db);
    if (query.department) {
        await assertActiveDepartment(db, query.department, "Invalid doctor list query.");
    }
    const filter = {
        applicationStatus: "approved",
        accountStatus: "active",
        profileCompleted: true,
    };
    const andClauses = [];
    if (query.department) {
        filter.department = query.department;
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
        const feeFilter = {};
        if (query.minFee !== undefined)
            feeFilter.$gte = query.minFee;
        if (query.maxFee !== undefined)
            feeFilter.$lte = query.maxFee;
        filter.consultationFeeBDT = feeFilter;
    }
    if (query.search) {
        const searchRegex = { $regex: escapeRegex(query.search), $options: "i" };
        const matchingUsers = await db
            .collection(BETTER_AUTH_USER_COLLECTION)
            .find({ name: searchRegex }, { projection: { _id: 1 } })
            .toArray();
        const matchedUserIds = matchingUsers
            .map((user) => user._id)
            .filter((id) => id instanceof ObjectId);
        const searchOr = [{ specialtyTitle: searchRegex }];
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
    const doctorDocs = docs;
    const nameByUserId = await resolveDoctorNamesByUserIds(db, doctorDocs
        .map((doc) => doc.userId)
        .filter((id) => id instanceof ObjectId));
    const data = doctorDocs.map((doc) => {
        const { userId, ...publicProfile } = doc;
        return {
            ...publicProfile,
            name: userId instanceof ObjectId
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
