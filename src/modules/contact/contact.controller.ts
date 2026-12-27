import type { Request, Response } from "express";
import type { Db } from "mongodb";
import { logError } from "../../utils/logger.js";
import {
  ContactServiceError,
  createContactTicket,
} from "./contact.service.js";
import { parseContactCreatePayload } from "./contact.validation.js";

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

const requestContext = (req: Request) => ({
  method: req.method,
  path: req.originalUrl.split("?")[0],
});

const getDb = (req: Request): Db | null => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") {
    return null;
  }
  return db as Db;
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

export const createContactMessage = async (req: Request, res: Response) => {
  try {
    const parsed = parseContactCreatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid contact message.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const ticket = await createContactTicket(db, parsed.data);

    return sendSuccess(
      res,
      201,
      "Your message has been received. We'll get back to you soon.",
      ticket,
    );
  } catch (error) {
    if (error instanceof ContactServiceError) {
      const details = Array.isArray(error.details)
        ? error.details.filter(
            (detail): detail is string => typeof detail === "string",
          )
        : undefined;
      if (error.code === "VALIDATION_ERROR") {
        return sendError(res, error.statusCode, error.message, details);
      }
      return sendError(res, error.statusCode, error.message);
    }

    logError("api.contact.create.failed", error, requestContext(req));
    // Do not expose internal errors or stack traces.
    return sendError(res, 500, "Internal server error.");
  }
};
