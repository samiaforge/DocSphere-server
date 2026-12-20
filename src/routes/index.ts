import { Router } from "express";
import adminRouter from "../modules/admin/admin.routes.js";
import doctorRouter from "../modules/doctor/doctor.routes.js";
import departmentRouter from "../modules/department/department.routes.js";

const router = Router();

router.use("/admin", adminRouter);
router.use("/specialists", doctorRouter);
router.use("/departments", departmentRouter);

export default router;
