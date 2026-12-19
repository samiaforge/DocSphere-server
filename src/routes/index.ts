import { Router } from "express";
import doctorRouter from "../modules/doctor/doctor.routes.js";
import departmentRouter from "../modules/department/department.routes.js";

const router = Router();

router.use("/specialists", doctorRouter);
router.use("/departments", departmentRouter);

export default router;
