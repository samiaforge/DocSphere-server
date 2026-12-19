
import { Router } from "express";
import doctorRouter from "../modules/doctor/doctor.routes.js";

const router = Router();

router.use("/specialists", doctorRouter);

export default router;
