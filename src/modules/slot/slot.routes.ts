import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  createSlot,
  deleteMySlot,
  listAvailableSlots,
  listMySlots,
  updateMySlot,
} from "./slot.controller.js";

export const slotRouter = Router();

// Public availability for patient booking. Registered before "/:id" routes.
slotRouter.get("/available", listAvailableSlots);

// Operator slot management: JWT authentication + operator role.
slotRouter.post("/", authenticate, authorizeRoles("operator"), createSlot);
slotRouter.get("/", authenticate, authorizeRoles("operator"), listMySlots);
slotRouter.patch("/:id", authenticate, authorizeRoles("operator"), updateMySlot);
slotRouter.delete(
  "/:id",
  authenticate,
  authorizeRoles("operator"),
  deleteMySlot,
);

export default slotRouter;
