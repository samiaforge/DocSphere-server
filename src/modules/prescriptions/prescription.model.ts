import type { Collection, Db, IndexDescription } from "mongodb";
import type { Prescription } from "./prescription.interface.ts";

export const PRESCRIPTION_COLLECTION = "prescriptions" as const;
export type PrescriptionDocument = Prescription;

export const prescriptionIndexes: IndexDescription[] = [
  {
    key: { appointmentId: 1 },
    unique: true,
    name: "uniq_prescriptions_appointmentId",
  },
  { key: { patientUserId: 1, issuedAt: -1 }, name: "idx_prescriptions_patient_issuedAt" },
  { key: { doctorId: 1, issuedAt: -1 }, name: "idx_prescriptions_doctor_issuedAt" },
];

export const getPrescriptionCollection = (db: Db): Collection<PrescriptionDocument> =>
  db.collection<PrescriptionDocument>(PRESCRIPTION_COLLECTION);

export const ensurePrescriptionIndexes = async (db: Db): Promise<void> => {
  await getPrescriptionCollection(db).createIndexes(prescriptionIndexes);
};
