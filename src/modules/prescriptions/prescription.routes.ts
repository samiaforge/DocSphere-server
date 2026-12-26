import { Router } from "express";
import { authenticate, authorizeRoles } from "../../middleware/auth.middleware.js";
import { getConsultationPrescription, listMine, saveConsultation } from "./prescription.controller.js";

export const prescriptionRouter = Router();

// Patient: list own prescriptions
prescriptionRouter.get("/me", authenticate, authorizeRoles("user"), listMine);

// Doctor: get/save consultation + prescription for an appointment they own
prescriptionRouter.get("/appointment/:id", authenticate, authorizeRoles("operator"), getConsultationPrescription);
prescriptionRouter.put("/appointment/:id", authenticate, authorizeRoles("operator"), saveConsultation);

export default prescriptionRouter;
