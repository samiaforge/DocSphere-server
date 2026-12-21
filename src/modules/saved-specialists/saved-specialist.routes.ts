import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  getSavedSpecialistStatus,
  listMySavedSpecialists,
  saveSpecialist,
  unsaveSpecialist,
} from "./saved-specialist.controller.js";

export const savedSpecialistRouter = Router();

// Every saved-specialist endpoint belongs to the authenticated patient only.
savedSpecialistRouter.get(
  "/",
  authenticate,
  authorizeRoles("user"),
  listMySavedSpecialists,
);

savedSpecialistRouter.get(
  "/:doctorId/status",
  authenticate,
  authorizeRoles("user"),
  getSavedSpecialistStatus,
);

savedSpecialistRouter.post(
  "/:doctorId",
  authenticate,
  authorizeRoles("user"),
  saveSpecialist,
);

savedSpecialistRouter.delete(
  "/:doctorId",
  authenticate,
  authorizeRoles("user"),
  unsaveSpecialist,
);

export default savedSpecialistRouter;
