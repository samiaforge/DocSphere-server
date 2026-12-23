import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  createReview,
  listDoctorReviews,
  listFeaturedReviews,
} from "./review.controller.js";

export const reviewRouter = Router();

// Public approved reviews for the Home page.
reviewRouter.get("/featured", listFeaturedReviews);

// Only authenticated patients (`user` role) may submit reviews. Operators
// (doctors) and admins are explicitly excluded.
reviewRouter.post(
  "/",
  authenticate,
  authorizeRoles("user"),
  createReview,
);

/**
 * Specialist-scoped reviews, mounted at /api/specialists so the public URL is
 * GET /api/specialists/:id/reviews.
 */
export const specialistReviewRouter = Router();

specialistReviewRouter.get("/:id/reviews", listDoctorReviews);

export default reviewRouter;
