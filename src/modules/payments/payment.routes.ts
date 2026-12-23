import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  getPaymentById,
  handlePaymentCancel,
  handlePaymentFail,
  handlePaymentIpn,
  handlePaymentSuccess,
  initiatePayment,
  listPayments,
} from "./payment.controller.js";

export const paymentRouter = Router();

// Patient payment history and admin transaction audit.
paymentRouter.get(
  "/",
  authenticate,
  authorizeRoles("user", "admin"),
  listPayments,
);

// Patient records an unpaid payment attempt for an appointment.
paymentRouter.post(
  "/init",
  authenticate,
  authorizeRoles("user"),
  initiatePayment,
);

// Gateway redirect callbacks (SSLCommerz posts form-encoded fields). Also accept GET for safety.
paymentRouter.post("/success", handlePaymentSuccess);
paymentRouter.get("/success", handlePaymentSuccess);
paymentRouter.post("/fail", handlePaymentFail);
paymentRouter.get("/fail", handlePaymentFail);
paymentRouter.post("/cancel", handlePaymentCancel);
paymentRouter.get("/cancel", handlePaymentCancel);

// SSLCommerz IPN (server-to-server notification, POST only, must answer 200).
paymentRouter.post("/ipn", handlePaymentIpn);

// Single payment receipt lookup (patient owner or admin).
paymentRouter.get(
  "/:id",
  authenticate,
  authorizeRoles("user", "admin"),
  getPaymentById,
);

export default paymentRouter;
