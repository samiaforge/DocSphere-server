import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  getAdminAnalytics,
  getOperatorAnalytics,
} from "./analytics.controller.js";

export const analyticsRouter = Router();

// Operator analytics: verified JWT identity plus the `operator` role. The
// service additionally scopes every query to the caller's own doctor profile.
analyticsRouter.get(
  "/operator",
  authenticate,
  authorizeRoles("operator"),
  getOperatorAnalytics,
);

// Admin analytics: platform-wide figures across every doctor. Restricted to
// the `admin` role; no id is accepted from the client.
analyticsRouter.get(
  "/admin",
  authenticate,
  authorizeRoles("admin"),
  getAdminAnalytics,
);

export default analyticsRouter;
