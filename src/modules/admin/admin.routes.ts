import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  approveDoctorApplication,
  getDoctorApplicationById,
  listPendingDoctorApplications,
  reactivateDoctor,
  rejectDoctorApplication,
  suspendDoctor,
  updateDoctorVerification,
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

// Suspend an approved, active doctor account (admin only).
adminRouter.patch(
  "/doctors/:id/suspend",
  authenticate,
  authorizeRoles("admin"),
  suspendDoctor,
);

// Reactivate an approved, inactive doctor account (admin only).
adminRouter.patch(
  "/doctors/:id/reactivate",
  authenticate,
  authorizeRoles("admin"),
  reactivateDoctor,
);

// Toggle an approved doctor's verified badge (admin only).
adminRouter.patch(
  "/doctors/:id/verification",
  authenticate,
  authorizeRoles("admin"),
  updateDoctorVerification,
);

export default adminRouter;
