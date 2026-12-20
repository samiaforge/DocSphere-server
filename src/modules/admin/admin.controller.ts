import type { Request, Response } from "express";
import {
  AdminServiceError,
  approveDoctorApplication as approveDoctorApplicationService,
  getDoctorApplicationById as getDoctorApplicationByIdService,
  listPendingDoctorApplications as listPendingDoctorApplicationsService,
  reactivateDoctor as reactivateDoctorService,
  rejectDoctorApplication as rejectDoctorApplicationService,
  suspendDoctor as suspendDoctorService,
  updateDoctorVerificationBadge as updateDoctorVerificationBadgeService,
} from "./admin.service.ts";
import {
  parseAdminDoctorApprovePayload,
  parseAdminDoctorIdParam,
  parseAdminDoctorListQuery,
  parseAdminDoctorRejectPayload,
  parseAdminDoctorVerificationPayload,
} from "./admin.validation.ts";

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

const sendError = (
  res: Response,
  statusCode: number,
  message: string,
  errors?: string[],
) => {
  const body: ApiError = { success: false, message };
  if (errors && errors.length > 0) body.errors = errors;
  return res.status(statusCode).json(body);
};

const getDb = (req: Request) => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") {
    return null;
  }
  return db as import("mongodb").Db;
};

const handleControllerError = (res: Response, error: unknown) => {
  if (error instanceof AdminServiceError) {
    if (error.code === "VALIDATION_ERROR") {
      const details = Array.isArray(error.details)
        ? error.details.filter((detail): detail is string => typeof detail === "string")
        : undefined;
      return sendError(res, error.statusCode, error.message, details);
    }
    return sendError(res, error.statusCode, error.message);
  }

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

export const listPendingDoctorApplications = async (
  req: Request,
  res: Response,
) => {
  try {
    const parsed = parseAdminDoctorListQuery(req.query);
    if (!parsed.ok) {
      return sendError(
        res,
        400,
        "Invalid doctor verification query.",
        parsed.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listPendingDoctorApplicationsService(db, parsed.data);
    return sendSuccess(
      res,
      200,
      "Pending doctor applications fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const getDoctorApplicationById = async (
  req: Request,
  res: Response,
) => {
  try {
    const parsed = parseAdminDoctorIdParam(req.params.id);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await getDoctorApplicationByIdService(db, parsed.data);
    return sendSuccess(
      res,
      200,
      "Doctor application fetched successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const approveDoctorApplication = async (
  req: Request,
  res: Response,
) => {
  try {
    const admin = req.user;
    if (!admin) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAdminDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsedId.errors);
    }

    const parsedBody = parseAdminDoctorApprovePayload(req.body);
    if (!parsedBody.ok) {
      return sendError(
        res,
        400,
        "Invalid doctor approval payload.",
        parsedBody.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await approveDoctorApplicationService(
      db,
      parsedId.data,
      admin.id,
      parsedBody.data,
    );
    return sendSuccess(
      res,
      200,
      "Doctor application approved successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const rejectDoctorApplication = async (
  req: Request,
  res: Response,
) => {
  try {
    const admin = req.user;
    if (!admin) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAdminDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsedId.errors);
    }

    const parsedBody = parseAdminDoctorRejectPayload(req.body);
    if (!parsedBody.ok) {
      return sendError(
        res,
        400,
        "Invalid doctor rejection payload.",
        parsedBody.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await rejectDoctorApplicationService(
      db,
      parsedId.data,
      admin.id,
      parsedBody.data,
    );
    return sendSuccess(
      res,
      200,
      "Doctor application rejected successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const suspendDoctor = async (req: Request, res: Response) => {
  try {
    const parsedId = parseAdminDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await suspendDoctorService(db, parsedId.data);
    return sendSuccess(
      res,
      200,
      "Doctor account suspended successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const reactivateDoctor = async (req: Request, res: Response) => {
  try {
    const parsedId = parseAdminDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await reactivateDoctorService(db, parsedId.data);
    return sendSuccess(
      res,
      200,
      "Doctor account reactivated successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const updateDoctorVerification = async (
  req: Request,
  res: Response,
) => {
  try {
    const parsedId = parseAdminDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid doctor id.", parsedId.errors);
    }

    const parsedBody = parseAdminDoctorVerificationPayload(req.body);
    if (!parsedBody.ok) {
      return sendError(
        res,
        400,
        "Invalid doctor verification payload.",
        parsedBody.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const detail = await updateDoctorVerificationBadgeService(
      db,
      parsedId.data,
      parsedBody.data,
    );
    return sendSuccess(
      res,
      200,
      "Doctor verification badge updated successfully.",
      detail,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};
