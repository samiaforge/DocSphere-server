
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

// Operator/doctor profile management (admins may also manage profiles).
doctorRouter.post(
  "/",
  authenticate,
  authorizeRoles("operator", "admin"),
  createDoctorProfile,
);
doctorRouter.patch(
  "/me",
  authenticate,
  authorizeRoles("operator", "admin"),
  updateMyDoctorProfile,
);

export default doctorRouter;