import type { Request, Response } from "express";
import type { Db } from "mongodb";
import { logError } from "../../utils/logger.js";
import {
  AnalyticsServiceError,
  getAdminAnalytics as getAdminAnalyticsService,
  getOperatorAnalytics as getOperatorAnalyticsService,
} from "./analytics.service.ts";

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

const requestContext = (req: Request) => ({
  method: req.method,
  path: req.originalUrl.split("?")[0],
});

const handleControllerError = (
  req: Request,
  res: Response,
  error: unknown,
) => {
  if (error instanceof AnalyticsServiceError) {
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

  logError("api.analytics.request.failed", error, requestContext(req));

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

/**
 * `GET /api/analytics/operator`
 *
 * Returns revenue, appointment volume and consultation progress for the
 * authenticated operator's own doctor profile.
 */
export const getOperatorAnalytics = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    if (user.role !== "operator") {
      return sendError(
        res,
        403,
        "Only operators can view operator analytics.",
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const analytics = await getOperatorAnalyticsService(db, user.id);

    return sendSuccess(
      res,
      200,
      "Operator analytics fetched successfully.",
      analytics,
    );
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};

/**
 * `GET /api/analytics/admin`
 *
 * Returns platform-wide revenue, booking, user and specialist figures across
 * every doctor. Aggregation is done entirely in MongoDB.
 */
export const getAdminAnalytics = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    if (user.role !== "admin") {
      return sendError(res, 403, "Only admins can view admin analytics.");
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const analytics = await getAdminAnalyticsService(db);

    return sendSuccess(
      res,
      200,
      "Admin analytics fetched successfully.",
      analytics,
    );
  } catch (error) {
    return handleControllerError(req, res, error);
  }
};
