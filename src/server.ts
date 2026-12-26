import app from "./app.js";
import { ensureDatabase } from "./config/bootstrap.js";
import { startAppointmentStatusScheduler } from "./modules/appointments/appointment.scheduler.js";
import { logError, logEvent } from "./utils/logger.js";

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    const db = await ensureDatabase(app);

    // Only the long-running Node process uses an in-process timer. Vercel
    // serverless functions rely on the secured /api/cron/appointment-status
    // cron instead, since setInterval cannot survive function suspension.
    startAppointmentStatusScheduler(db);

    app.listen(PORT, () => {
      logEvent("info", "server.listening", { port: Number(PORT) });
    });
  } catch (error) {
    logError("server.start.failed", error);
    process.exit(1);
  }
}

startServer();
