
import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  createDoctorProfile,
  listPublicDoctors,
  updateMyDoctorProfile,
} from "./doctor.controller.js";

export const doctorRouter = Router();

// Public doctor listing
doctorRouter.get("/", listPublicDoctors);

// Doctor applications and profiles.
// New applicants start with the default `user` role and must be able to submit
// and update their own application while it awaits admin approval.
doctorRouter.post(
  "/",
  authenticate,
  authorizeRoles("user", "operator", "admin"),
  createDoctorProfile,
);
doctorRouter.patch(
  "/me",
  authenticate,
  authorizeRoles("user", "operator", "admin"),
  updateMyDoctorProfile,
);

export default doctorRouter;