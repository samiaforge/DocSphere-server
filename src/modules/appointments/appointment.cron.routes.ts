import { Router } from "express";
import type { Db } from "mongodb";

import { requireCronSecret } from "../../middleware/cron.middleware.js";
import { logError, logEvent } from "../../utils/logger.js";
import { runAppointmentStatusSweep } from "./appointment.service.js";

export const appointmentCronRouter = Router();

/**
 * Invoked by Vercel Cron (GET) to keep appointment statuses current without
 * relying on in-process timers in serverless functions.
 */
appointmentCronRouter.get("/", requireCronSecret, async (req, res) => {
  const db = (req.app.locals as { db?: Db }).db;
  if (!db) {
    res.status(503).json({
      success: false,
      message: "Database connection is not available.",
    });
    return;
  }

  const startedAt = Date.now();

  try {
    const cancelled = await runAppointmentStatusSweep(db);
    logEvent("info", "appointments.cron.sweep.completed", {
      cancelled,
      durationMs: Date.now() - startedAt,
    });
    res.status(200).json({
      success: true,
      message: "Appointment status sweep completed.",
      data: { cancelled },
    });
  } catch (error) {
    logError("appointments.cron.sweep.failed", error, {
      durationMs: Date.now() - startedAt,
    });
    res.status(500).json({
      success: false,
      message: "Appointment status sweep failed.",
    });
  }
});

export default appointmentCronRouter;
