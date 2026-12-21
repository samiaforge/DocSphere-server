import type { Collection, Db, IndexDescription } from "mongodb";
import type { SavedSpecialist } from "./saved-specialist.interface.ts";

export const SAVED_SPECIALIST_COLLECTION = "saved_specialists" as const;

export type SavedSpecialistDocument = SavedSpecialist;

export const savedSpecialistIndexes: IndexDescription[] = [
  {
    // A patient can save each specialist only once.
    key: { patientUserId: 1, doctorId: 1 },
    unique: true,
    name: "uniq_saved_specialists_patient_doctor",
  },
  {
    // Patient dashboard listing, newest saves first.
    key: { patientUserId: 1, createdAt: -1 },
    name: "idx_saved_specialists_patient_createdAt",
  },
];

export const getSavedSpecialistCollection = (
  db: Db,
): Collection<SavedSpecialistDocument> => {
  return db.collection<SavedSpecialistDocument>(SAVED_SPECIALIST_COLLECTION);
};

export const ensureSavedSpecialistIndexes = async (db: Db): Promise<void> => {
  await getSavedSpecialistCollection(db).createIndexes(savedSpecialistIndexes);
};
