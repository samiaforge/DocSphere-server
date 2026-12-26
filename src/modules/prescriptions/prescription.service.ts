import type { Collection, Db, IndexDescription } from "mongodb";
import { ObjectId } from "mongodb";
import { getAppointmentCollection } from "../appointments/appointment.model.js";
import { getDoctorProfileCollection } from "../doctor/doctor.model.js";
import { getPrescriptionCollection } from "./prescription.model.js";
import type { ConsultationSavePayload } from "./prescription.validation.js";
import type { Prescription, PrescriptionView } from "./prescription.interface.js";
import { AppointmentServiceError, resolveOperatorDoctorId } from "../appointments/appointment.service.js";
import type { AppointmentStatus } from "../appointments/appointment.interface.js";

const toObjectId = (value: string | ObjectId, fieldName: string): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) return new ObjectId(value);
  throw new AppointmentServiceError(400, "VALIDATION_ERROR", `Invalid ${fieldName}.`);
};

const OPERATOR_STATUS_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  pending: ["in-progress"],
  "in-progress": ["completed"],
  completed: [],
  cancelled: [],
};

export const saveConsultationAndIssuePrescription = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
  payload: ConsultationSavePayload,
): Promise<{ appointmentStatus: AppointmentStatus; prescription: PrescriptionView }> => {
  const doctorId = await resolveOperatorDoctorId(db, authenticatedUserId);
  const appointments = getAppointmentCollection(db);
  const prescriptions = getPrescriptionCollection(db);

  const appointment = await appointments.findOne({ _id: appointmentId, doctorId });
  if (!appointment) throw new AppointmentServiceError(404, "NOT_FOUND", "Appointment not found.");
  if (appointment.status === "cancelled") {
    throw new AppointmentServiceError(409, "CONFLICT", "Cancelled appointments cannot be consulted.");
  }

  // status rule
  const nextStatus = payload.appointmentStatus;
  if (nextStatus !== appointment.status) {
    const allowed = OPERATOR_STATUS_TRANSITIONS[appointment.status] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw new AppointmentServiceError(409, "CONFLICT", `Cannot change appointment status from '${appointment.status}' to '${nextStatus}'.`);
    }
    if ((appointment.paymentStatus ?? "unpaid") !== "paid" && (nextStatus === "in-progress" || nextStatus === "completed")) {
      throw new AppointmentServiceError(409, "CONFLICT", "Unpaid appointments cannot be moved to in-progress or completed.");
    }
  }

  const now = new Date();
  // The unique index on appointmentId plus this upsert-style update keeps
  // repeated submissions idempotent: one prescription per appointment.
  const prescriptionSet = {
    diagnosis: payload.diagnosis,
    medicineName: payload.medicineName,
    dosage: payload.dosage,
    frequency: payload.frequency,
    duration: payload.duration,
    advice: payload.advice ?? "",
    updatedAt: now,
  };
  const existing = await prescriptions.findOne({ appointmentId: appointment._id });

  let prescriptionDoc: Prescription;
  if (existing) {
    const updated = await prescriptions.findOneAndUpdate(
      { _id: existing._id, appointmentId: appointment._id },
      { $set: prescriptionSet },
      { returnDocument: "after" },
    );
    prescriptionDoc = (updated ?? existing) as Prescription;
  } else {
    const doc: Prescription = {
      appointmentId: appointment._id,
      doctorId: appointment.doctorId,
      patientUserId: appointment.patientUserId,
      diagnosis: prescriptionSet.diagnosis,
      medicineName: prescriptionSet.medicineName,
      dosage: prescriptionSet.dosage,
      frequency: prescriptionSet.frequency,
      duration: prescriptionSet.duration,
      ...(prescriptionSet.advice ? { advice: prescriptionSet.advice } : {}),
      issuedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const result = await prescriptions.insertOne(doc as Prescription);
      prescriptionDoc = { _id: result.insertedId, ...doc };
    } catch (err: unknown) {
      if (err && typeof err === "object" && (err as { code?: number }).code === 11000) {
        // Concurrent submit won the unique index; update that prescription
        // instead of creating a duplicate.
        const raced = await prescriptions.findOneAndUpdate(
          { appointmentId: appointment._id },
          { $set: prescriptionSet },
          { returnDocument: "after" },
        );
        if (!raced) throw err;
        prescriptionDoc = raced as Prescription;
      } else {
        throw err;
      }
    }
  }

  // update appointment consultation progress/attendance/notes (+ status if changed)
  const appointmentUpdate: Record<string, unknown> = {
    attendanceMarked: payload.attendanceMarked,
    consultationNotes: payload.advice ?? "",
    diagnosis: payload.diagnosis,
    updatedAt: now,
  };
  if (nextStatus !== appointment.status) appointmentUpdate.status = nextStatus;

  const apptResult = await appointments.findOneAndUpdate(
    { _id: appointment._id, doctorId, status: appointment.status },
    { $set: appointmentUpdate },
    { returnDocument: "after" },
  );
  // if status changed concurrently, handle gracefully
  let finalStatus: AppointmentStatus = nextStatus;
  if (!apptResult) {
    // refetch; if prescription saved, still return ok with current status
    const fresh = await appointments.findOne({ _id: appointment._id, doctorId });
    if (!fresh) throw new AppointmentServiceError(404, "NOT_FOUND", "Appointment not found.");
    finalStatus = fresh.status;
    // if status was requested to change but couldn't due to race, report conflict only when different
    if (nextStatus !== appointment.status && fresh.status !== nextStatus) {
      throw new AppointmentServiceError(409, "CONFLICT", "Appointment status was changed by another request. Please refresh and try again.");
    }
  } else {
    finalStatus = apptResult.status;
  }

  return {
    appointmentStatus: finalStatus,
    prescription: {
      _id: (prescriptionDoc._id as ObjectId).toString(),
      appointmentId: prescriptionDoc.appointmentId.toString(),
      doctorId: prescriptionDoc.doctorId.toString(),
      patientUserId: prescriptionDoc.patientUserId.toString(),
      diagnosis: prescriptionDoc.diagnosis,
      medicineName: prescriptionDoc.medicineName,
      dosage: prescriptionDoc.dosage,
      frequency: prescriptionDoc.frequency,
      duration: prescriptionDoc.duration,
      ...(prescriptionDoc.advice ? { advice: prescriptionDoc.advice } : {}),
      issuedAt: prescriptionDoc.issuedAt,
      createdAt: prescriptionDoc.createdAt,
      updatedAt: prescriptionDoc.updatedAt,
    },
  };
};

export const getPrescriptionByAppointmentForDoctor = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PrescriptionView | null> => {
  const doctorId = await resolveOperatorDoctorId(db, authenticatedUserId);
  const appointment = await getAppointmentCollection(db).findOne({ _id: appointmentId, doctorId }, { projection: { _id: 1 } });
  if (!appointment) throw new AppointmentServiceError(404, "NOT_FOUND", "Appointment not found.");
  const p = await getPrescriptionCollection(db).findOne({ appointmentId });
  if (!p) return null;
  return {
    _id: (p._id as ObjectId).toString(),
    appointmentId: p.appointmentId.toString(),
    doctorId: p.doctorId.toString(),
    patientUserId: p.patientUserId.toString(),
    diagnosis: p.diagnosis,
    medicineName: p.medicineName,
    dosage: p.dosage,
    frequency: p.frequency,
    duration: p.duration,
    ...(p.advice ? { advice: p.advice } : {}),
    issuedAt: p.issuedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
};

export const listMyPrescriptions = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<PrescriptionView[]> => {
  const patientUserId = toObjectId(authenticatedUserId, "authenticated user id");
  const list = await getPrescriptionCollection(db).find({ patientUserId }).sort({ issuedAt: -1, _id: -1 }).toArray();
  if (list.length === 0) return [];

  const doctorIds = Array.from(new Map(list.map((p) => [p.doctorId.toString(), p.doctorId])).values());
  const appointmentIds = Array.from(new Map(list.map((p) => [p.appointmentId.toString(), p.appointmentId])).values());
  const doctors = await getDoctorProfileCollection(db).find({ _id: { $in: doctorIds } }, { projection: { _id: 1, userId: 1, specialtyTitle: 1, department: 1, clinicAffiliation: 1 } }).toArray();
  // resolve doctor names
  const userIds = doctors.map((d) => d.userId);
  const idMatchers: Array<ObjectId | string> = userIds.flatMap((id) => [id, id.toHexString()]);
  const users = idMatchers.length
    ? await db
        .collection<{ _id: ObjectId | string; name?: unknown }>("user")
        .find({ _id: { $in: idMatchers } }, { projection: { _id: 1, name: 1 } })
        .toArray()
    : [];
  const nameByUserId = new Map(users.map((u) => [u._id.toString(), typeof u.name === "string" ? u.name : null]));
  const doctorById = new Map(doctors.map((d) => [d._id.toString(), {
    name: nameByUserId.get(d.userId.toString()) ?? null,
    specialtyTitle: d.specialtyTitle,
    department: d.department,
    clinicAffiliation: typeof d.clinicAffiliation === "string" ? d.clinicAffiliation : null,
  }]));

  const appts = await getAppointmentCollection(db).find({ _id: { $in: appointmentIds } }, { projection: { _id: 1, date: 1, startTime: 1, endTime: 1, mode: 1 } }).toArray();
  const apptById = new Map(appts.map((a) => [a._id.toString(), { date: a.date, startTime: a.startTime, endTime: a.endTime, mode: a.mode }]));

  return list.map((p) => ({
    _id: (p._id as ObjectId).toString(),
    appointmentId: p.appointmentId.toString(),
    doctorId: p.doctorId.toString(),
    patientUserId: p.patientUserId.toString(),
    diagnosis: p.diagnosis,
    medicineName: p.medicineName,
    dosage: p.dosage,
    frequency: p.frequency,
    duration: p.duration,
    ...(p.advice ? { advice: p.advice } : {}),
    issuedAt: p.issuedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    doctor: doctorById.get(p.doctorId.toString()) ?? null,
    appointment: apptById.get(p.appointmentId.toString()) ?? null,
  }));
};
