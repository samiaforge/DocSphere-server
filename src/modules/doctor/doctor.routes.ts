
import { Router } from "express";
import {
  createDoctorProfile,
  listPublicDoctors,
  updateMyDoctorProfile,
} from "./doctor.controller.js";

export const doctorRouter = Router();

// Public doctor listing
doctorRouter.get("/", listPublicDoctors);

// Enable after authentication and operator authorization middleware are added.
// doctorRouter.post("/", authenticate, requireOperator, createDoctorProfile);
// doctorRouter.patch("/me", authenticate, requireOperator, updateMyDoctorProfile);

export default doctorRouter;