import type { Request, Response } from "express";
import type { Db } from "mongodb";
import {
  getPaymentById as getPaymentByIdService,
  getPaymentResultRedirectUrl,
  handlePaymentCancelCallback,
  handlePaymentFailCallback,
  handlePaymentIpnCallback,
  handlePaymentSuccessCallback,
  initializePaymentSession as initializePaymentSessionService,
  listPayments as listPaymentsService,
  PaymentServiceError,
} from "./payment.service.ts";
import {
  parsePaymentCallbackPayload,
  parsePaymentIdParam,
  parsePaymentInitPayload,
  parsePaymentListQuery,
} from "./payment.validation.ts";

type ApiSuccess<T> = {
  success: true;
  message: string;
  data: T;
  meta?: unknown;
};

type ApiError = {
  success: false;
  message: string;
  errors?: string[];
};

const sendSuccess = <T>(
  res: Response,
  statusCode: number,
  message: string,
  data: T,
  meta?: unknown,
) => {
  const body: ApiSuccess<T> = { success: true, message, data };
  if (meta !== undefined) body.meta = meta;
  return res.status(statusCode).json(body);
};

const sendError = (
  res: Response,
  statusCode: number,
  message: string,
  errors?: string[],
) => {
  const body: ApiError = { success: false, message };
  if (errors && errors.length > 0) body.errors = errors;
  return res.status(statusCode).json(body);
};

const getDb = (req: Request) => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") {
    return null;
  }
  return db as Db;
};

const handleControllerError = (res: Response, error: unknown) => {
  if (error instanceof PaymentServiceError) {
    if (error.code === "VALIDATION_ERROR") {
      const details = Array.isArray(error.details)
        ? error.details.filter(
            (detail): detail is string => typeof detail === "string",
          )
        : undefined;
      return sendError(res, error.statusCode, error.message, details);
    }
    return sendError(res, error.statusCode, error.message);
  }

  // Do not expose internal errors or stack traces.
  return sendError(res, 500, "Internal server error.");
};

const getCallbackSource = (req: Request): unknown => {
  // SSLCommerz redirects via POST form fields; support query as a fallback.
  const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
  const query = req.query && typeof req.query === "object" ? (req.query as Record<string, unknown>) : {};
  return { ...query, ...body };
};

const redirectToPaymentResult = (
  res: Response,
  args: { outcome: "success" | "fail" | "cancel"; appointmentId?: string | null; reason?: string | null },
) => {
  let target: string;
  try {
    target = getPaymentResultRedirectUrl(args);
  } catch {
    // Do not send the patient to a localhost URL when the frontend URL is
    // missing in production; surface the misconfiguration instead.
    return sendError(res, 500, "Payment result redirect is not configured.");
  }
  return res.redirect(303, target);
};

export const listPayments = async (req: Request, res: Response) => {
  try {
    const actor = req.user;
    if (!actor) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsed = parsePaymentListQuery(req.query);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid payment query.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await listPaymentsService(db, actor, parsed.data);
    return sendSuccess(
      res,
      200,
      "Payments fetched successfully.",
      result.data,
      result.meta,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

export const getPaymentById = async (req: Request, res: Response) => {
  try {
    const actor = req.user;
    if (!actor) {
      return sendError(res, 401, "Authentication required.");
    }

    const parsedId = parsePaymentIdParam(req.params.id);
    if (!parsedId.ok) {
      return sendError(res, 400, "Invalid payment id.", parsedId.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const payment = await getPaymentByIdService(db, actor, parsedId.data);
    return sendSuccess(res, 200, "Payment fetched successfully.", payment);
  } catch (error) {
    return handleControllerError(res, error);
  }
};

/**
 * Initializes an SSLCommerz Sandbox session for the patient's appointment and
 * returns the hosted payment URL alongside the persisted payment attempt.
 */
export const initiatePayment = async (req: Request, res: Response) => {
  try {
    const actor = req.user;
    if (!actor) {
      return sendError(res, 401, "Authentication required.");
    }
    if (actor.role !== "user") {
      return sendError(res, 403, "Only patients can initiate payments.");
    }

    const parsed = parsePaymentInitPayload(req.body);
    if (!parsed.ok) {
      return sendError(res, 400, "Invalid payment payload.", parsed.errors);
    }

    const db = getDb(req);
    if (!db) {
      return sendError(res, 500, "Internal server error.");
    }

    const result = await initializePaymentSessionService(
      db,
      actor.id,
      parsed.data.appointmentId,
    );
    return sendSuccess(
      res,
      201,
      "SSLCommerz payment session initialized successfully.",
      result,
    );
  } catch (error) {
    return handleControllerError(res, error);
  }
};

/**
 * SSLCommerz success redirect callback.
 * Validates the transaction server-side before marking payment/appointment paid.
 */
export const handlePaymentSuccess = async (req: Request, res: Response) => {
  const parsed = parsePaymentCallbackPayload(getCallbackSource(req));
  if (!parsed.ok) {
    return redirectToPaymentResult(res, { outcome: "fail", reason: "invalid_callback" });
  }

  try {
    const db = getDb(req);
    if (!db) {
      return redirectToPaymentResult(res, { outcome: "fail", reason: "server_error" });
    }

    const result = await handlePaymentSuccessCallback(db, parsed.data);
    // If the record was already paid, treat as success (idempotent). Never downgrade.
    return redirectToPaymentResult(res, {
      outcome: "success",
      appointmentId: result.appointmentId.toString(),
    });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      // A paid record should never be reported as failure.
      if (error.code === "CONFLICT" && /already marked as paid/i.test(error.message)) {
        return redirectToPaymentResult(res, { outcome: "success" });
      }
      return redirectToPaymentResult(res, {
        outcome: "fail",
        reason: error.code.toLowerCase(),
      });
    }
    return redirectToPaymentResult(res, { outcome: "fail", reason: "server_error" });
  }
};

/** SSLCommerz fail redirect callback. Does not overwrite a paid record. */
export const handlePaymentFail = async (req: Request, res: Response) => {
  const parsed = parsePaymentCallbackPayload(getCallbackSource(req));
  if (!parsed.ok) {
    return redirectToPaymentResult(res, { outcome: "fail", reason: "invalid_callback" });
  }

  try {
    const db = getDb(req);
    if (!db) return redirectToPaymentResult(res, { outcome: "fail", reason: "server_error" });

    const result = await handlePaymentFailCallback(db, parsed.data);
    // If already paid, keep it as success.
    if (result.payment.status === "paid") {
      return redirectToPaymentResult(res, { outcome: "success", appointmentId: result.appointmentId.toString() });
    }
    return redirectToPaymentResult(res, { outcome: "fail", appointmentId: result.appointmentId.toString() });
  } catch (error) {
    if (error instanceof PaymentServiceError && error.statusCode === 404) {
      return redirectToPaymentResult(res, { outcome: "fail", reason: "not_found" });
    }
    return redirectToPaymentResult(res, { outcome: "fail", reason: "server_error" });
  }
};

/** SSLCommerz cancel redirect callback. Does not overwrite a paid record. */
export const handlePaymentCancel = async (req: Request, res: Response) => {
  const parsed = parsePaymentCallbackPayload(getCallbackSource(req));
  if (!parsed.ok) {
    return redirectToPaymentResult(res, { outcome: "cancel", reason: "invalid_callback" });
  }

  try {
    const db = getDb(req);
    if (!db) return redirectToPaymentResult(res, { outcome: "cancel", reason: "server_error" });

    const result = await handlePaymentCancelCallback(db, parsed.data);
    // If already paid, keep it as success.
    if (result.payment.status === "paid") {
      return redirectToPaymentResult(res, { outcome: "success", appointmentId: result.appointmentId.toString() });
    }
    return redirectToPaymentResult(res, { outcome: "cancel", appointmentId: result.appointmentId.toString() });
  } catch (error) {
    if (error instanceof PaymentServiceError && error.statusCode === 404) {
      return redirectToPaymentResult(res, { outcome: "cancel", reason: "not_found" });
    }
    return redirectToPaymentResult(res, { outcome: "cancel", reason: "server_error" });
  }
};

/**
 * SSLCommerz IPN callback (server-to-server). Unlike the browser redirects it
 * must answer with HTTP 200 instead of a redirect. Payment state only changes
 * through the same validation/verification path as the success callback.
 */
export const handlePaymentIpn = async (req: Request, res: Response) => {
  const source = getCallbackSource(req) as Record<string, unknown>;
  const parsed = parsePaymentCallbackPayload(source);

  // A malformed notification cannot be fixed by retrying; acknowledge it.
  if (!parsed.ok) {
    return res.status(200).type("text/plain").send("IPN acknowledged.");
  }

  const gatewayStatus =
    typeof source.status === "string" ? source.status : undefined;

  try {
    const db = getDb(req);
    if (!db) {
      return res.status(500).type("text/plain").send("Database unavailable.");
    }

    await handlePaymentIpnCallback(db, parsed.data, gatewayStatus);
    return res.status(200).type("text/plain").send("IPN received.");
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      if (error.statusCode >= 500) {
        // Transient gateway/database/configuration problem: ask for a retry.
        return res.status(502).type("text/plain").send("IPN retry requested.");
      }
      // Invalid, conflicting or unknown transaction: retrying cannot help.
      return res.status(200).type("text/plain").send("IPN acknowledged.");
    }
    return res.status(500).type("text/plain").send("IPN error.");
  }
};
