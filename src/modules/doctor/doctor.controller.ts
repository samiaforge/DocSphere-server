import type { Request, Response } from "express";
import type { UserRole } from "../../types/auth.ts";
import type { DoctorProfile } from "./doctor.interface.ts";
import {
  createDoctorProfile as createDoctorProfileService,
  DoctorServiceError,
  getMyDoctorProfile as getMyDoctorProfileService,
  getPublicDoctorById as getPublicDoctorByIdService,
  listPublicDoctors as listPublicDoctorsService,
  updateMyDoctorProfile as updateMyDoctorProfileService,
} from "./doctor.service.ts";
import {
  parseDoctorCreatePayload,
  parseDoctorIdParam,
  parseDoctorListQuery,
  parseDoctorUpdatePayload,
} from "./doctor.validation.ts";
import { logError } from "../../utils/logger.js";

const requestContext = (req: Request) => ({
  method: req.method,
  path: req.originalUrl.split("?")[0],
});

type AuthenticatedUser = {
  id: string;
  role: UserRole;
};

type ApiSuccess<T> = {
  success: true;
  message: string;
  data: T;
  meta?: unknown;
};

type ApiError = {
  success: false;
  message: string;
  errors?: string[];
};

const sendSuccess = <T>(
  res: Response,
  statusCode: number,
  message: string,
  data: T,
  meta?: unknown,
) => {
  const body: ApiSuccess<T> = { success: true, message, data };
  if (meta !== undefined) body.meta = meta;
  return res.status(statusCode).json(body);
};

const sendError = (res: Response, statusCode: number, message: string, errors?: string[]) => {
  const body: ApiError = { success: false, message };
  if (errors && errors.length > 0) body.errors = errors;
  return res.status(statusCode).json(body);
};

const getAuthenticatedUser = (req: Request): AuthenticatedUser | null => {
  const user = req.user;
  if (!user) return null;
  const id = typeof user.id === "string" ? user.id.trim() : "";
  if (!id) return null;
  return { id, role: user.role };
};

const toSafeDoctorProfileResponse = (profile: {
  _id?: unknown;
  department: unknown;
  specialtyTitle: unknown;
  qualifications: unknown;
  yearsOfExperience: unknown;
  professionalDescription: unknown;
  consultationFeeBDT: unknown;
  medicalLicenseUrl?: unknown;
  profileImagePath?: unknown;
  city: unknown;
  clinicAffiliation?: unknown;
  profileCompleted: unknown;
  applicationStatus: unknown;
  isVerifiedBadge: unknown;
  accountStatus: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}) => {
  return {
    _id: profile._id,
    department: profile.department,
    specialtyTitle: profile.specialtyTitle,
    qualifications: profile.qualifications,
    yearsOfExperience: profile.yearsOfExperience,
    professionalDescription: profile.professionalDescription,
    consultationFeeBDT: profile.consultationFeeBDT,
    medicalLicenseUrl: profile.medicalLicenseUrl,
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

/**
 * Owner-facing profile view. Unlike the public projection it includes the
 * doctor's own license number (editable through PATCH /me) and admin review
 * metadata (read-only). Protected lifecycle fields are returned only so the
 * profile page can display them as read-only status.
 */
const toMyDoctorProfileResponse = (profile: DoctorProfile) => {
  return {
    _id: profile._id,
    department: profile.department,
    specialtyTitle: profile.specialtyTitle,
    qualifications: profile.qualifications,
    yearsOfExperience: profile.yearsOfExperience,
    professionalDescription: profile.professionalDescription,
    consultationFeeBDT: profile.consultationFeeBDT,
    medicalLicenseNumber: profile.medicalLicenseNumber,
    medicalLicenseUrl: profile.medicalLicenseUrl ?? null,
    profileImagePath: profile.profileImagePath,
    city: profile.city,
    clinicAffiliation: profile.clinicAffiliation,
    profileCompleted: profile.profileCompleted,
    applicationStatus: profile.applicationStatus,
    isVerifiedBadge: profile.isVerifiedBadge,
    accountStatus: profile.accountStatus,
    adminReview: profile.adminReview ?? null,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
};

const getDb = (req: Request) => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") {
    return null;
  }
  return db as import("mongodb").Db;
};

/**
 * Returns the request-scoped database or answers 500 after logging why it is
 * missing. A missing database means the serverless bootstrap did not run.
 */
const requireDb = (req: Request, res: Response) => {
  const db = getDb(req);
  if (!db) {
    logError(
      "api.database_not_initialized",
      new Error("req.app.locals.db is not set; database bootstrap did not run."),
      requestContext(req),
    );
    sendError(res, 500, "Internal server error.");
    return null;
  }
  return db;
};

const handleControllerError = (
  req: Request,
  res: Response,
  error: unknown,
) => {
  if (error instanceof DoctorServiceError) {
    if (error.code === "VALIDATION_ERROR") {
      const details = Array.isArray(error.details)
        ? (error.details.filter((d): d is string => typeof d === "string"))
        : undefined;
      return sendError(res, error.statusCode, error.message, details);
    }
    return sendError(res, error.statusCode, error.message);
  }

  logError("api.specialists.request.failed", error, requestContext(req));

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

export const createDoctorProfile = async (req: Request, res: Response) => {
  try {
    const authenticatedUser = getAuthenticatedUser(req);
    if (!authenticatedUser) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseDoctorCreatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid doctor profile payload.", parsed.errors);
    }

    const db = requireDb(req, res);
    if (!db) return;

    const profile = await createDoctorProfileService(db, authenticatedUser.id, parsed.data);
    return sendSuccess(
      res,
      201,
      "Doctor profile created successfully.",
      toSafeDoctorProfileResponse(profile),
    );
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};

export const getMyDoctorProfile = async (req: Request, res: Response) => {
  try {
    const authenticatedUser = getAuthenticatedUser(req);
    if (!authenticatedUser) {
      return sendError(res, 401, "Authentication required.");
    }

    const db = requireDb(req, res);
    if (!db) return;

    const profile = await getMyDoctorProfileService(db, authenticatedUser.id);
    return sendSuccess(
      res,
      200,
      "Doctor profile fetched successfully.",
      toMyDoctorProfileResponse(profile),
    );
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};

export const updateMyDoctorProfile = async (req: Request, res: Response) => {
  try {
    const authenticatedUser = getAuthenticatedUser(req);
    if (!authenticatedUser) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseDoctorUpdatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid doctor profile update payload.", parsed.errors);
    }

    const db = requireDb(req, res);
    if (!db) return;

    const profile = await updateMyDoctorProfileService(
      db,
      authenticatedUser.id,
      parsed.data,
      authenticatedUser.role,
    );
    return sendSuccess(
      res,
      200,
      "Doctor profile updated successfully.",
      toSafeDoctorProfileResponse(profile),
    );
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};

export const listPublicDoctors = async (req: Request, res: Response) => {
  try {
    const parsed = parseDoctorListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid doctor list query.", parsed.errors);
    }

    const db = requireDb(req, res);
    if (!db) return;

    const result = await listPublicDoctorsService(db, parsed.data);
    return sendSuccess(res, 200, "Doctors fetched successfully.", result.data, result.meta);
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};

export const getPublicDoctorById = async (req: Request, res: Response) => {
  try {
    const parsed = parseDoctorIdParam(req.params.id);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsed.errors);
    }

    const db = requireDb(req, res);
    if (!db) return;

    const doctor = await getPublicDoctorByIdService(db, parsed.data);
    return sendSuccess(res, 200, "Doctor fetched successfully.", doctor);
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};
