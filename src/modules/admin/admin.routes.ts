import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import { listPendingDoctorApplications } from "./admin.controller.js";

export const adminRouter = Router();

// Doctor verification queue (admin only).
adminRouter.get(
  "/doctors",
  authenticate,
  authorizeRoles("admin"),
  listPendingDoctorApplications,
);

export default adminRouter;
