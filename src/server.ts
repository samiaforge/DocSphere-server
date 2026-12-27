import app from "./app.js";
import { ensureDatabase } from "./config/bootstrap.js";
import { logError, logEvent } from "./utils/logger.js";

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await ensureDatabase(app);

    app.listen(PORT, () => {
      logEvent("info", "server.listening", { port: Number(PORT) });
    });
  } catch (error) {
    logError("server.start.failed", error);
    process.exit(1);
  }
}

startServer();
