import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  createSlot as createSlotService,
  deleteMySlot as deleteMySlotService,
  listAvailableSlots as listAvailableSlotsService,
  listMySlots as listMySlotsService,
  SlotServiceError,
  updateMySlot as updateMySlotService,
} from "./slot.service.ts";
import {
  parseAvailableSlotListQuery,
  parseMySlotListQuery,
  parseSlotCreatePayload,
  parseSlotIdParam,
  parseSlotUpdatePayload,
} from "./slot.validation.ts";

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
  return db as Db;
};

const handleControllerError = (res: Response, error: unknown) => {
  if (error instanceof SlotServiceError) {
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

export const createSlot = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseSlotCreatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid consultation slot payload.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const slot = await createSlotService(db, user.id, parsed.data);
    return sendSuccess(
      res,
      201,
      "Consultation slot created successfully.",
      slot,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listMySlots = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseMySlotListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid consultation slot query.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listMySlotsService(db, user.id, parsed.data);
    return sendSuccess(
      res,
      200,
      "Consultation slots fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const updateMySlot = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseSlotIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid slot id.", parsedId.errors);
    }

    const parsedBody = parseSlotUpdatePayload(req.body);
    if (!parsedBody.ok) {
      return sendError(
        res,
        400,
        "Invalid consultation slot update payload.",
        parsedBody.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const slot = await updateMySlotService(
      db,
      user.id,
      parsedId.data,
      parsedBody.data,
    );
    return sendSuccess(
      res,
      200,
      "Consultation slot updated successfully.",
      slot,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const deleteMySlot = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseSlotIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid slot id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const deleted = await deleteMySlotService(db, user.id, parsedId.data);
    return sendSuccess(
      res,
      200,
      "Consultation slot deleted successfully.",
      deleted,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listAvailableSlots = async (req: Request, res: Response) => {
  try {
    const parsed = parseAvailableSlotListQuery(req.query);
    if (!parsed.ok) {
      return sendError(
        res,
        400,
        "Invalid available slot query.",
        parsed.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listAvailableSlotsService(db, parsed.data);
    return sendSuccess(
      res,
      200,
      "Available consultation slots fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};
