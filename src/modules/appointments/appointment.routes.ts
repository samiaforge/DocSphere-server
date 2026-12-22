import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  cancelMyAppointment,
  createAppointment,
  getMyAppointmentById,
  listDoctorAppointments,
  listMyAppointments,
  payAppointment,
  updateAppointmentStatus,
} from "./appointment.controller.js";

export const appointmentRouter = Router();

// Patient booking.
appointmentRouter.post(
  "/",
  authenticate,
  authorizeRoles("user"),
  createAppointment,
);

// Patient's own appointments.
appointmentRouter.get(
  "/me",
  authenticate,
  authorizeRoles("user"),
  listMyAppointments,
);

// Operator patient queue.
appointmentRouter.get(
  "/doctor",
  authenticate,
  authorizeRoles("operator"),
  listDoctorAppointments,
);

// Single appointment owned by the authenticated patient (after static paths).
appointmentRouter.get(
  "/:id",
  authenticate,
  authorizeRoles("user"),
  getMyAppointmentById,
);

// Operator progresses an appointment: pending -> in-progress -> completed.
appointmentRouter.patch(
  "/:id/status",
  authenticate,
  authorizeRoles("operator"),
  updateAppointmentStatus,
);

// Patient pays for an unpaid appointment.
appointmentRouter.patch(
  "/:id/pay",
  authenticate,
  authorizeRoles("user"),
  payAppointment,
);

// Patient cancels a pending appointment.
appointmentRouter.patch(
  "/:id/cancel",
  authenticate,
  authorizeRoles("user"),
  cancelMyAppointment,
);

export default appointmentRouter;
