import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  approveDoctorApplication,
  getDoctorApplicationById,
  listDoctorApplications,
  listUsers,
  reactivateDoctor,
  rejectDoctorApplication,
  suspendDoctor,
  updateDoctorVerification,
  updateUser,
} from "./admin.controller.js";

export const adminRouter = Router();

// User directory with search and pagination (admin only).
adminRouter.get(
  "/users",
  authenticate,
  authorizeRoles("admin"),
  listUsers,
);

// Update a user's role and/or account status (admin only).
adminRouter.patch(
  "/users/:id",
  authenticate,
  authorizeRoles("admin"),
  updateUser,
);

// Doctor verification queue (admin only).
adminRouter.get(
  "/doctors",
  authenticate,
  authorizeRoles("admin"),
  listDoctorApplications,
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
