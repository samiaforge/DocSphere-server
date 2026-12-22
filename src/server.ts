import app from "./app.js";
import { connectToMongoDB } from "./config/db.js";
import { ensureAppointmentIndexes } from "./modules/appointments/appointment.model.js";
import { seedDepartments } from "./modules/department/department.seed.js";
import { ensurePaymentIndexes } from "./modules/payments/payment.model.js";
import { ensureSavedSpecialistIndexes } from "./modules/saved-specialists/saved-specialist.model.js";
import { ensureSlotIndexes } from "./modules/slot/slot.model.js";

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    const client = await connectToMongoDB();

    const database = client.db("docspheredb");

    app.locals.db = database;

    await seedDepartments(database);
    await ensureSlotIndexes(database);
    await ensureAppointmentIndexes(database);
    await ensurePaymentIndexes(database);
    await ensureSavedSpecialistIndexes(database);

    app.listen(PORT, () => {
      console.log(`DocSphere server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

startServer();
