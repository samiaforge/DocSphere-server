import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  AppointmentServiceError,
  cancelMyAppointment as cancelMyAppointmentService,
  createAppointment as createAppointmentService,
  getMyAppointmentById as getMyAppointmentByIdService,
  listAllAppointmentsForAdmin as listAllAppointmentsForAdminService,
  listDoctorAppointments as listDoctorAppointmentsService,
  listMyAppointments as listMyAppointmentsService,
  payAppointment as payAppointmentService,
  updateAppointmentStatus as updateAppointmentStatusService,
} from "./appointment.service.ts";
import {
  parseAppointmentCreatePayload,
  parseAppointmentIdParam,
  parseAppointmentListQuery,
  parseAppointmentStatusPayload,
} from "./appointment.validation.ts";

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
  if (error instanceof AppointmentServiceError) {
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

export const createAppointment = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    // Only patients (`user` role) may book. Operators (doctors) and admins are
    // rejected even if the route-level guard is ever bypassed.
    if (user.role !== "user") {
      return sendError(res, 403, "Only patients can book appointments.");
    }

    const parsed = parseAppointmentCreatePayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid appointment payload.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const appointment = await createAppointmentService(
      db,
      user.id,
      parsed.data,
    );
    return sendSuccess(
      res,
      201,
      "Appointment booked successfully.",
      appointment,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listMyAppointments = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseAppointmentListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid appointment query.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listMyAppointmentsService(db, user.id, parsed.data);
    return sendSuccess(
      res,
      200,
      "Appointments fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const getMyAppointmentById = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAppointmentIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid appointment id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const appointment = await getMyAppointmentByIdService(
      db,
      user.id,
      parsedId.data,
    );
    return sendSuccess(
      res,
      200,
      "Appointment fetched successfully.",
      appointment,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listDoctorAppointments = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parseAppointmentListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid appointment query.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listDoctorAppointmentsService(
      db,
      user.id,
      parsed.data,
    );
    return sendSuccess(
      res,
      200,
      "Appointments fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const listAdminAppointments = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    if (user.role !== "admin") {
      return sendError(res, 403, "Only administrators can view all appointments.");
    }

    const parsed = parseAppointmentListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid appointment query.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listAllAppointmentsForAdminService(db, parsed.data);
    return sendSuccess(
      res,
      200,
      "Appointments fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const updateAppointmentStatus = async (
  req: Request,
  res: Response,
) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAppointmentIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid appointment id.", parsedId.errors);
    }

    const parsedBody = parseAppointmentStatusPayload(req.body);
    if (!parsedBody.ok) {
      return sendError(
        res,
        400,
        "Invalid appointment status payload.",
        parsedBody.errors,
      );
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const appointment = await updateAppointmentStatusService(
      db,
      user.id,
      parsedId.data,
      parsedBody.data,
    );
    return sendSuccess(
      res,
      200,
      "Appointment status updated successfully.",
      appointment,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const cancelMyAppointment = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAppointmentIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid appointment id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const appointment = await cancelMyAppointmentService(
      db,
      user.id,
      parsedId.data,
    );
    return sendSuccess(
      res,
      200,
      "Appointment cancelled successfully.",
      appointment,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const payAppointment = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parseAppointmentIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid appointment id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const appointment = await payAppointmentService(
      db,
      user.id,
      parsedId.data,
    );
    return sendSuccess(
      res,
      200,
      "Appointment payment completed successfully.",
      appointment,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};
