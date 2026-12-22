import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  createDepartment as createDepartmentService,
  deleteDepartment as deleteDepartmentService,
  DepartmentServiceError,
  listAdminDepartments as getAdminDepartments,
  listDepartments as getDepartments,
  updateDepartment as updateDepartmentService,
} from "./department.service.js";
import {
  parseDepartmentCreatePayload,
  parseDepartmentIdParam,
  parseDepartmentUpdatePayload,
} from "./department.validation.js";
import { logError } from "../../utils/logger.js";

const requestContext = (req: Request) => ({
  method: req.method,
  path: req.originalUrl.split("?")[0],
});

const getDb = (req: Request): Db => {
  const db = req.app.locals.db as Db | undefined;

  if (!db) {
    throw new Error("Database connection is not available.");
  }

  return db;
};

type ApiError = {
  success: false;
  message: string;
  errors?: string[];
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

const handleDepartmentError = (
  req: Request,
  res: Response,
  error: unknown,
) => {
  if (error instanceof DepartmentServiceError) {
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

  logError("api.departments.request.failed", error, requestContext(req));
  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

export const listDepartments = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const db = getDb(req);

    const departments = await getDepartments(db);

    res.status(200).json({
      success: true,
      message: "Departments retrieved successfully.",
      data: departments,
    });
  } catch (error) {
    logError("api.departments.list.failed", error, requestContext(req));

    res.status(500).json({
      success: false,
      message: "Failed to retrieve departments.",
    });
  }
};

export const listAdminDepartments = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const db = getDb(req);

    const departments = await getAdminDepartments(db);

    res.status(200).json({
      success: true,
      message: "Departments retrieved successfully.",
      data: departments,
    });
  } catch (error) {
    handleDepartmentError(req, res, error);
  }
};

export const createDepartment = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const parsed = parseDepartmentCreatePayload(req.body);
    if (!parsed.ok) {
      sendError(res, 400, "Invalid department payload.", parsed.errors);
      return;
    }

    const db = getDb(req);
    const department = await createDepartmentService(db, parsed.data);

    res.status(201).json({
      success: true,
      message: "Department created successfully.",
      data: department,
    });
  } catch (error) {
    handleDepartmentError(req, res, error);
  }
};

export const updateDepartment = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const parsedId = parseDepartmentIdParam(req.params.id);
    if (!parsedId.ok) {
      sendError(res, 400, "Invalid department id.", parsedId.errors);
      return;
    }

    const parsedBody = parseDepartmentUpdatePayload(req.body);
    if (!parsedBody.ok) {
      sendError(res, 400, "Invalid department update payload.", parsedBody.errors);
      return;
    }

    const db = getDb(req);
    const department = await updateDepartmentService(
      db,
      parsedId.data,
      parsedBody.data,
    );

    res.status(200).json({
      success: true,
      message: "Department updated successfully.",
      data: department,
    });
  } catch (error) {
    handleDepartmentError(req, res, error);
  }
};

export const deleteDepartment = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const parsedId = parseDepartmentIdParam(req.params.id);
    if (!parsedId.ok) {
      sendError(res, 400, "Invalid department id.", parsedId.errors);
      return;
    }

    const db = getDb(req);
    const department = await deleteDepartmentService(db, parsedId.data);

    res.status(200).json({
      success: true,
      message: "Department deleted successfully.",
      data: department,
    });
  } catch (error) {
    handleDepartmentError(req, res, error);
  }
};
