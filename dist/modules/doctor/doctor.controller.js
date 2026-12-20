import { createDoctorProfile as createDoctorProfileService, DoctorServiceError, listPublicDoctors as listPublicDoctorsService, updateMyDoctorProfile as updateMyDoctorProfileService, } from "./doctor.service.js";
import { parseDoctorCreatePayload, parseDoctorListQuery, parseDoctorUpdatePayload, } from "./doctor.validation.js";
const sendSuccess = (res, statusCode, message, data, meta) => {
    const body = { success: true, message, data };
    if (meta !== undefined)
        body.meta = meta;
    return res.status(statusCode).json(body);
};
const sendError = (res, statusCode, message, errors) => {
    const body = { success: false, message };
    if (errors && errors.length > 0)
        body.errors = errors;
    return res.status(statusCode).json(body);
};
const getAuthenticatedUser = (req) => {
    const user = req.user;
    if (!user)
        return null;
    const id = typeof user.id === "string" ? user.id.trim() : "";
    if (!id)
        return null;
    return { id, role: user.role };
};
const toSafeDoctorProfileResponse = (profile) => {
    return {
        _id: profile._id,
        department: profile.department,
        specialtyTitle: profile.specialtyTitle,
        qualifications: profile.qualifications,
        yearsOfExperience: profile.yearsOfExperience,
        professionalDescription: profile.professionalDescription,
        consultationFeeBDT: profile.consultationFeeBDT,
        profileImagePath: profile.profileImagePath,
        city: profile.city,
        clinicAffiliation: profile.clinicAffiliation,
        profileCompleted: profile.profileCompleted,
        applicationStatus: profile.applicationStatus,
        isVerifiedBadge: profile.isVerifiedBadge,
        accountStatus: profile.accountStatus,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
    };
};
const getDb = (req) => {
    const db = req.app.locals.db;
    if (!db || typeof db.collection !== "function") {
        return null;
    }
    return db;
};
const handleControllerError = (res, error) => {
    if (error instanceof DoctorServiceError) {
        if (error.code === "VALIDATION_ERROR") {
            const details = Array.isArray(error.details)
                ? (error.details.filter((d) => typeof d === "string"))
                : undefined;
            return sendError(res, error.statusCode, error.message, details);
        }
        return sendError(res, error.statusCode, error.message);
    }
    // Do not expose internal errors or stack traces.
    return sendError(res, 500, "Internal server error.");
};
export const createDoctorProfile = async (req, res) => {
    try {
        const authenticatedUser = getAuthenticatedUser(req);
        if (!authenticatedUser) {
            return sendError(res, 401, "Authentication required.");
        }
        const parsed = parseDoctorCreatePayload(req.body);
        if (!parsed.ok) {
            return sendError(res, 400, "Invalid doctor profile payload.", parsed.errors);
        }
        const db = getDb(req);
        if (!db) {
            return sendError(res, 500, "Internal server error.");
        }
        const profile = await createDoctorProfileService(db, authenticatedUser.id, parsed.data);
        return sendSuccess(res, 201, "Doctor profile created successfully.", toSafeDoctorProfileResponse(profile));
    }
    catch (error) {
        return handleControllerError(res, error);
    }
};
export const updateMyDoctorProfile = async (req, res) => {
    try {
        const authenticatedUser = getAuthenticatedUser(req);
        if (!authenticatedUser) {
            return sendError(res, 401, "Authentication required.");
        }
        const parsed = parseDoctorUpdatePayload(req.body);
        if (!parsed.ok) {
            return sendError(res, 400, "Invalid doctor profile update payload.", parsed.errors);
        }
        const db = getDb(req);
        if (!db) {
            return sendError(res, 500, "Internal server error.");
        }
        const profile = await updateMyDoctorProfileService(db, authenticatedUser.id, parsed.data, authenticatedUser.role);
        return sendSuccess(res, 200, "Doctor profile updated successfully.", toSafeDoctorProfileResponse(profile));
    }
    catch (error) {
        return handleControllerError(res, error);
    }
};
export const listPublicDoctors = async (req, res) => {
    try {
        const parsed = parseDoctorListQuery(req.query);
        if (!parsed.ok) {
            return sendError(res, 400, "Invalid doctor list query.", parsed.errors);
        }
        const db = getDb(req);
        if (!db) {
            return sendError(res, 500, "Internal server error.");
        }
        const result = await listPublicDoctorsService(db, parsed.data);
        return sendSuccess(res, 200, "Doctors fetched successfully.", result.data, result.meta);
    }
    catch (error) {
        return handleControllerError(res, error);
    }
};
