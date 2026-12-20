import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  getDoctorApplicationById,
  listPendingDoctorApplications,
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

export default adminRouter;
