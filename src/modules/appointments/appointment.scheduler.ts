import type { Db } from "mongodb";
import { logError, logEvent } from "../../utils/logger.js";
import { runAppointmentStatusSweep } from "./appointment.service.js";

/** How often the server checks for unpaid appointments past their start time. */
const DEFAULT_SWEEP_INTERVAL_MS = 15 * 1000;

let activeTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Starts the server-side background sweep that cancels unpaid appointments at
 * their scheduled start time and advances paid appointments by the clock.
 *
 * Started only by `server.ts` for long-running Node processes (e.g. Render).
 * Vercel serverless deployments use the Vercel Cron endpoint instead.
 */
export const startAppointmentStatusScheduler = (
  db: Db,
  intervalMs: number = DEFAULT_SWEEP_INTERVAL_MS,
): void => {
  if (activeTimer) return;

  let inFlight = false;

  const sweep = async (): Promise<void> => {
    if (inFlight) return;
    inFlight = true;
    const startedAt = Date.now();

    try {
      const cancelled = await runAppointmentStatusSweep(db);
      if (cancelled > 0) {
        logEvent("info", "appointments.scheduler.cancelled_unpaid", {
          cancelled,
          durationMs: Date.now() - startedAt,
        });
      }
    } catch (error) {
      logError("appointments.scheduler.failed", error, {
        durationMs: Date.now() - startedAt,
      });
    } finally {
      inFlight = false;
    }
  };

  void sweep();
  activeTimer = setInterval(() => {
    void sweep();
  }, intervalMs);
  // Do not keep the Node process alive solely for this timer on shutdown.
  activeTimer.unref?.();
};
