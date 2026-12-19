import type { Request, Response } from "express";
import {
  createDoctorProfile as createDoctorProfileService,
  DoctorServiceError,
  listPublicDoctors as listPublicDoctorsService,
  updateMyDoctorProfile as updateMyDoctorProfileService,
} from "./doctor.service.ts";
import {
  parseDoctorCreatePayload,
  parseDoctorListQuery,
  parseDoctorUpdatePayload,
} from "./doctor.validation.ts";

/**
 * Minimal request-context shape expected from verified auth middleware.
 * No auth middleware exists in this codebase yet; this type is a local adapter
 * point only (no authentication logic is implemented here).
 */
type AuthenticatedRequest = Request & {
  user?: {
    id?: string;
  };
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

const getAuthenticatedUserId = (req: Request): string | null => {
  const authReq = req as AuthenticatedRequest;
  const id = authReq.user?.id;
  return typeof id === "string" && id.trim().length > 0 ? id : null;
};

const toSafeDoctorProfileResponse = (profile: {
  _id?: unknown;
  department: unknown;
  specialtyTitle: unknown;
  qualifications: unknown;
  yearsOfExperience: unknown;
  professionalDescription: unknown;
  consultationFeeBDT: unknown;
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

const getDb = (req: Request) => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") {
    return null;
  }
  return db as import("mongodb").Db;
};

const handleControllerError = (res: Response, error: unknown) => {
  if (error instanceof DoctorServiceError) {
    if (error.code === "VALIDATION_ERROR") {
      const details = Array.isArray(error.details)
        ? (error.details.filter((d): d is string => typeof d === "string"))
        : undefined;
      return sendError(res, error.statusCode, error.message, details);
    }
    return sendError(res, error.statusCode, error.message);
  }

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

export const createDoctorProfile = async (req: Request, res: Response) => {
  try {
    const authenticatedUserId = getAuthenticatedUserId(req);
    if (!authenticatedUserId) {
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

    const profile = await createDoctorProfileService(db, authenticatedUserId, parsed.data);
    return sendSuccess(
      res,
      201,
      "Doctor profile created successfully.",
      toSafeDoctorProfileResponse(profile),
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const updateMyDoctorProfile = async (req: Request, res: Response) => {
  try {
    const authenticatedUserId = getAuthenticatedUserId(req);
    if (!authenticatedUserId) {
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

    const profile = await updateMyDoctorProfileService(db, authenticatedUserId, parsed.data);
    return sendSuccess(
      res,
      200,
      "Doctor profile updated successfully.",
      toSafeDoctorProfileResponse(profile),
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listPublicDoctors = async (req: Request, res: Response) => {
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
  } catch (error) {
    return handleControllerError(res, error);
  }
};
