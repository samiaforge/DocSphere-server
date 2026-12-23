import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import { getOperatorAnalytics } from "./analytics.controller.js";

export const analyticsRouter = Router();

// Operator analytics: verified JWT identity plus the `operator` role. The
// service additionally scopes every query to the caller's own doctor profile.
analyticsRouter.get(
  "/operator",
  authenticate,
  authorizeRoles("operator"),
  getOperatorAnalytics,
);

export default analyticsRouter;
