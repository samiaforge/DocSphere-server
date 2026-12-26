import type { ObjectId } from "mongodb";

export interface Prescription {
  _id?: ObjectId;
  appointmentId: ObjectId;
  doctorId: ObjectId;
  patientUserId: ObjectId;
  diagnosis: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  duration: string;
  advice?: string;
  issuedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface PrescriptionView extends Omit<Prescription, "_id" | "appointmentId" | "doctorId" | "patientUserId"> {
  _id: string;
  appointmentId: string;
  doctorId: string;
  patientUserId: string;
  doctor?: {
    name: string | null;
    specialtyTitle: string;
    department: string;
    clinicAffiliation: string | null;
  } | null;
  appointment?: {
    date: string;
    startTime: string;
    endTime: string;
    mode: "online" | "in-person";
  } | null;
}
