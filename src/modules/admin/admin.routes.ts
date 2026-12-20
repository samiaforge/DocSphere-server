import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  approveDoctorApplication,
  getDoctorApplicationById,
  listPendingDoctorApplications,
  rejectDoctorApplication,
} from "./admin.controller.js";

export const adminRouter = Router();

// Doctor verification queue (admin only).
adminRouter.get(
  "/doctors",
  authenticate,
  authorizeRoles("admin"),
  listPendingDoctorApplications,
);

// Single doctor application details (admin only).
adminRouter.get(
  "/doctors/:id",
  authenticate,
  authorizeRoles("admin"),
  getDoctorApplicationById,
);

// Approve a pending doctor application (admin only).
adminRouter.patch(
  "/doctors/:id/approve",
  authenticate,
  authorizeRoles("admin"),
  approveDoctorApplication,
);

// Reject a pending doctor application (admin only).
adminRouter.patch(
  "/doctors/:id/reject",
  authenticate,
  authorizeRoles("admin"),
  rejectDoctorApplication,
);

export default adminRouter;
