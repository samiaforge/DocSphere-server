import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  SavedSpecialistServiceError,
  getSavedSpecialistStatus as getSavedSpecialistStatusService,
  listMySavedSpecialists as listMySavedSpecialistsService,
  saveSpecialist as saveSpecialistService,
  unsaveSpecialist as unsaveSpecialistService,
} from "./saved-specialist.service.ts";
import { parseDoctorIdParam } from "./saved-specialist.validation.ts";

type ApiSuccess<T> = {
  success: true;
  message: string;
  data: T;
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
) => {
  const body: ApiSuccess<T> = { success: true, message, data };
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
  return db as Db;
};

const handleControllerError = (res: Response, error: unknown) => {
  if (error instanceof SavedSpecialistServiceError) {
    if (error.code === "VALIDATION_ERROR") {
      const details = Array.isArray(error.details)
        ? error.details.filter(
            (detail): detail is string => typeof detail === "string",
          )
        : undefined;
      return sendError(res, error.statusCode, error.message, details);
    }
    return sendError(res, error.statusCode, error.message);
  }

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

export const listMySavedSpecialists = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const specialists = await listMySavedSpecialistsService(db, user.id);
    return sendSuccess(
      res,
      200,
      "Saved specialists fetched successfully.",
      specialists,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const getSavedSpecialistStatus = async (
  req: Request,
  res: Response,
) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseDoctorIdParam(req.params.doctorId);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid specialist id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const saved = await getSavedSpecialistStatusService(
      db,
      user.id,
      parsedId.data,
    );
    return sendSuccess(res, 200, "Saved specialist status fetched.", {
      saved,
    });
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const saveSpecialist = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseDoctorIdParam(req.params.doctorId);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid specialist id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const saved = await saveSpecialistService(db, user.id, parsedId.data);
    return sendSuccess(res, 200, "Specialist saved successfully.", saved);
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const unsaveSpecialist = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseDoctorIdParam(req.params.doctorId);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid specialist id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    await unsaveSpecialistService(db, user.id, parsedId.data);
    return sendSuccess(res, 200, "Specialist removed from saved list.", {
      saved: false,
    });
  } catch (error) {
    return handleControllerError(res, error);
  }
};
