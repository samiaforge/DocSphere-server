import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  ReviewServiceError,
  createReview as createReviewService,
  listDoctorReviews as listDoctorReviewsService,
  listFeaturedReviews as listFeaturedReviewsService,
} from "./review.service.ts";
import {
  parseDoctorIdParam,
  parseFeaturedReviewQuery,
  parseReviewCreatePayload,
  parseReviewListQuery,
} from "./review.validation.ts";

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
  if (error instanceof ReviewServiceError) {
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

export const createReview = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    // Only patients (`user` role) may review. Operators (doctors) and admins
    // are rejected even if the route-level guard is ever bypassed.
    if (user.role !== "user") {
      return sendError(res, 403, "Only patients can submit reviews.");
    }

    const parsed = parseReviewCreatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid review payload.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const review = await createReviewService(db, user.id, parsed.data);
    return sendSuccess(res, 201, "Review submitted successfully.", review);
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listDoctorReviews = async (req: Request, res: Response) => {
  try {
    const parsedId = parseDoctorIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid specialist id.", parsedId.errors);
    }

    const parsedQuery = parseReviewListQuery(req.query);
    if (!parsedQuery.ok) {
      return sendError(res, 400, "Invalid review query.", parsedQuery.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listDoctorReviewsService(
      db,
      parsedId.data,
      parsedQuery.data,
    );
    return sendSuccess(
      res,
      200,
      "Reviews fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listFeaturedReviews = async (req: Request, res: Response) => {
  try {
    const parsedQuery = parseFeaturedReviewQuery(req.query);
    if (!parsedQuery.ok) {
      return sendError(res, 400, "Invalid review query.", parsedQuery.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const reviews = await listFeaturedReviewsService(db, parsedQuery.data.limit);
    return sendSuccess(
      res,
      200,
      "Featured reviews fetched successfully.",
      reviews,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};
