import type { Request, Response } from "express";
import { listDepartments as getDepartments } from "./department.service.js";
import type { Db } from "mongodb";

const getDb = (req: Request): Db => {
  const db = req.app.locals.db as Db | undefined;

  if (!db) {
    throw new Error("Database connection is not available.");
  }

  return db;
};

export const listDepartments = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const db = getDb(req);

    const departments = await getDepartments(db);

    res.status(200).json({
      success: true,
      message: "Departments retrieved successfully.",
      data: departments,
    });
  } catch (error) {
    console.error("List departments error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve departments.",
    });
  }
};