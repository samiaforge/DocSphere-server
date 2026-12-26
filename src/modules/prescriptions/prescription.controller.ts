import type { Request, Response } from "express";
import type { Db } from "mongodb";
import { ObjectId } from "mongodb";
import { AppointmentServiceError } from "../appointments/appointment.service.ts";
import { parseConsultationSavePayload } from "./prescription.validation.ts";
import { getPrescriptionByAppointmentForDoctor, listMyPrescriptions, saveConsultationAndIssuePrescription } from "./prescription.service.ts";

const getDb = (req: Request): Db | null => {
  const db = (req.app.locals as { db?: unknown }).db;
  if (!db || typeof (db as { collection?: unknown }).collection !== "function") return null;
  return db as Db;
};

const handleError = (res: Response, error: unknown) => {
  if (error instanceof AppointmentServiceError) {
    const details = Array.isArray(error.details) ? (error.details as string[]) : undefined;
    return res.status(error.statusCode).json({ success: false, message: error.message, ...(details ? { errors: details } : {}) });
  }
  return res.status(500).json({ success: false, message: "Internal server error." });
};

const parseId = (raw: unknown) => {
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{24}$/.test(raw)) return null;
  return new ObjectId(raw);
};

export const saveConsultation = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, message: "Authentication required." });
    if (user.role !== "operator") return res.status(403).json({ success: false, message: "Only doctors can save consultations." });
    const appointmentId = parseId(req.params.id);
    if (!appointmentId) return res.status(400).json({ success: false, message: "Invalid appointment id." });
    const parsed = parseConsultationSavePayload(req.body);
    if (!parsed.ok) return res.status(400).json({ success: false, message: "Invalid consultation payload.", errors: parsed.errors });
    const db = getDb(req);
    if (!db) return res.status(500).json({ success: false, message: "Internal server error." });
    const result = await saveConsultationAndIssuePrescription(db, user.id, appointmentId, parsed.data);
    return res.status(200).json({ success: true, message: "Consultation saved and prescription issued.", data: result });
  } catch (error) {
    return handleError(res, error);
  }
};

export const getConsultationPrescription = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, message: "Authentication required." });
    if (user.role !== "operator") return res.status(403).json({ success: false, message: "Only doctors can view consultation prescriptions." });
    const appointmentId = parseId(req.params.id);
    if (!appointmentId) return res.status(400).json({ success: false, message: "Invalid appointment id." });
    const db = getDb(req);
    if (!db) return res.status(500).json({ success: false, message: "Internal server error." });
    const data = await getPrescriptionByAppointmentForDoctor(db, user.id, appointmentId);
    return res.status(200).json({ success: true, message: "Prescription fetched successfully.", data });
  } catch (error) {
    return handleError(res, error);
  }
};

export const listMine = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, message: "Authentication required." });
    if (user.role !== "user") return res.status(403).json({ success: false, message: "Only patients can view their prescriptions." });
    const db = getDb(req);
    if (!db) return res.status(500).json({ success: false, message: "Internal server error." });
    const data = await listMyPrescriptions(db, user.id);
    return res.status(200).json({ success: true, message: "Prescriptions fetched successfully.", data });
  } catch (error) {
    return handleError(res, error);
  }
};
