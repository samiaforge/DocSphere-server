import type { Express } from "express";
import type { Db } from "mongodb";

import { connectToMongoDB, getDatabaseName } from "./db.js";
import { logError, logEvent } from "../utils/logger.js";
import { ensureAppointmentIndexes } from "../modules/appointments/appointment.model.js";
import { ensureContactTicketIndexes } from "../modules/contact/contact.model.js";
import { seedDepartments } from "../modules/department/department.seed.js";
import { ensurePaymentIndexes } from "../modules/payments/payment.model.js";
import { ensurePrescriptionIndexes } from "../modules/prescriptions/prescription.model.js";
import { ensureReviewIndexes } from "../modules/reviews/review.model.js";
import { ensureSavedSpecialistIndexes } from "../modules/saved-specialists/saved-specialist.model.js";
import { ensureSlotIndexes } from "../modules/slot/slot.model.js";

let bootstrapPromise: Promise<Db> | null = null;

const bootstrapSteps: ReadonlyArray<
  readonly [step: string, run: (database: Db) => Promise<void>]
> = [
  ["departments.seed", seedDepartments],
  ["slots.indexes", ensureSlotIndexes],
  ["appointments.indexes", ensureAppointmentIndexes],
  ["payments.indexes", ensurePaymentIndexes],
  ["prescriptions.indexes", ensurePrescriptionIndexes],
  ["reviews.indexes", ensureReviewIndexes],
  ["saved-specialists.indexes", ensureSavedSpecialistIndexes],
  ["contact-tickets.indexes", ensureContactTicketIndexes],
];

/**
 * Connect to MongoDB and run the one-time database setup.
 *
 * Both entrypoints share this: `server.ts` for a long-running Node process and
 * `app.ts` for serverless deployments (Vercel), where `server.ts` never runs.
 * The promise is cached so concurrent requests wait for the same setup.
 */
export function ensureDatabase(app: Express): Promise<Db> {
  if (!bootstrapPromise) {
    const startedAt = Date.now();
    logEvent("info", "database.bootstrap.start");

    bootstrapPromise = (async () => {
      const client = await connectToMongoDB();

      const database = client.db(getDatabaseName());

      app.locals.db = database;

      logEvent("info", "database.bootstrap.connected", {
        database: database.databaseName,
        durationMs: Date.now() - startedAt,
      });

      for (const [step, run] of bootstrapSteps) {
        const stepStartedAt = Date.now();
        await run(database);
        logEvent("info", "database.bootstrap.step.completed", {
          step,
          durationMs: Date.now() - stepStartedAt,
        });
      }

      logEvent("info", "database.bootstrap.ready", {
        database: database.databaseName,
        durationMs: Date.now() - startedAt,
      });

      return database;
    })().catch((error: unknown) => {
      bootstrapPromise = null;
      logError("database.bootstrap.failed", error, {
        durationMs: Date.now() - startedAt,
      });
      throw error;
    });
  }

  return bootstrapPromise;
}
