import { Router } from "express";
import {
  authenticate,
  authorizeRoles,
} from "../../middleware/auth.middleware.js";
import {
  createDepartment,
  deleteDepartment,
  listAdminDepartments,
  listDepartments,
  updateDepartment,
} from "./department.controller.js";

export const departmentRouter = Router();

// Public department listing with specialist and verified doctor counts.
departmentRouter.get("/", listDepartments);

export const departmentAdminRouter = Router();

// Admin department management: JWT authentication + admin role.
departmentAdminRouter.get(
  "/",
  authenticate,
  authorizeRoles("admin"),
  listAdminDepartments,
);
departmentAdminRouter.post(
  "/",
  authenticate,
  authorizeRoles("admin"),
  createDepartment,
);
departmentAdminRouter.patch(
  "/:id",
  authenticate,
  authorizeRoles("admin"),
  updateDepartment,
);
departmentAdminRouter.delete(
  "/:id",
  authenticate,
  authorizeRoles("admin"),
  deleteDepartment,
);

export default departmentRouter;
