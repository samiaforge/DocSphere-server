import { Router } from "express";
import { listDepartments } from "./department.controller.js";

export const departmentRouter = Router();

// Public department listing with verified doctor counts.
departmentRouter.get("/", listDepartments);

export default departmentRouter;