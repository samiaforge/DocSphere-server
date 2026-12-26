import { Router } from "express";
import adminRouter from "../modules/admin/admin.routes.js";
import analyticsRouter from "../modules/analytics/analytics.routes.js";
import appointmentCronRouter from "../modules/appointments/appointment.cron.routes.js";
import appointmentRouter from "../modules/appointments/appointment.routes.js";
import doctorRouter from "../modules/doctor/doctor.routes.js";
import departmentRouter, {
  departmentAdminRouter,
} from "../modules/department/department.routes.js";
import paymentRouter from "../modules/payments/payment.routes.js";
import reviewRouter, {
  specialistReviewRouter,
} from "../modules/reviews/review.routes.js";
import savedSpecialistRouter from "../modules/saved-specialists/saved-specialist.routes.js";
import slotRouter from "../modules/slot/slot.routes.js";
import uploadRouter from "../modules/upload/upload.routes.js";
import { chatRouter } from "../modules/chat/chat.routes.ts";
import prescriptionRouter from "../modules/prescriptions/prescription.routes.js";

const router = Router();

router.use("/admin/departments", departmentAdminRouter);
router.use("/admin", adminRouter);
router.use("/specialists", doctorRouter);
router.use("/specialists", specialistReviewRouter);
router.use("/departments", departmentRouter);
router.use("/slots", slotRouter);
router.use("/appointments", appointmentRouter);
router.use("/cron/appointment-status", appointmentCronRouter);
router.use("/analytics", analyticsRouter);
router.use("/payments", paymentRouter);
router.use("/reviews", reviewRouter);
router.use("/saved-specialists", savedSpecialistRouter);
router.use("/uploads", uploadRouter);
router.use("/chats", chatRouter);
router.use("/prescriptions", prescriptionRouter);


export default router;
