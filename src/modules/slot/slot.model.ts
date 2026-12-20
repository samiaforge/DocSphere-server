import type { Collection, Db, IndexDescription } from "mongodb";
import type { ConsultationSlot } from "./slot.interface.ts";

export const SLOT_COLLECTION = "consultation_slots" as const;

export type SlotDocument = ConsultationSlot;

export const slotIndexes: IndexDescription[] = [
  {
    // Operator schedule listing and overlap checks for one doctor.
    key: { doctorId: 1, date: 1, startTime: 1 },
    name: "idx_slots_doctor_date_startTime",
  },
  {
    // Operator listing filtered by status (available/booked/cancelled).
    key: { doctorId: 1, status: 1, date: 1 },
    name: "idx_slots_doctor_status_date",
  },
  {
    // Public availability: available slots by date and consultation mode.
    key: { status: 1, date: 1, mode: 1 },
    name: "idx_slots_public_availability",
  },
];

export const getSlotCollection = (db: Db): Collection<SlotDocument> => {
  return db.collection<SlotDocument>(SLOT_COLLECTION);
};

export const ensureSlotIndexes = async (db: Db): Promise<void> => {
  await getSlotCollection(db).createIndexes(slotIndexes);
};
