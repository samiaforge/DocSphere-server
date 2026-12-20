import express, {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { uploadProfileImage } from "./upload.controller.js";

export const uploadRouter = Router();

// The client sends the selected File as the raw request body. The 5MB limit
// matches the client-side validation and keeps request parsing bounded.
const rawImageBody = express.raw({ type: () => true, limit: "5mb" });

uploadRouter.post("/image", authenticate, rawImageBody, uploadProfileImage);

// Body-parser errors (e.g. an oversized image) must still return the API's
// JSON envelope instead of Express' default HTML error page.
uploadRouter.use(
  (
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
  ): void => {
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { type?: unknown }).type === "entity.too.large"
    ) {
      res.status(413).json({
        success: false,
        message: "Image must be 5MB or smaller.",
      });
      return;
    }

    console.error("Upload route error:", error);
    res.status(500).json({
      success: false,
      message: "Image upload failed.",
    });
  },
);

export default uploadRouter;
