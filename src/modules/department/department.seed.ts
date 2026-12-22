
import type { Db } from "mongodb";
import { getDepartmentCollection } from "./department.model.js";
import { logEvent } from "../../utils/logger.js";

const departments = [
  {
    name: "Cardiology",
    slug: "cardiology",
    description:
      "Specialized care for heart health and cardiovascular conditions.",
    iconName: "heart-pulse",
    sortOrder: 1,
  },
  {
    name: "Neurology",
    slug: "neurology",
    description:
      "Diagnosis and care for brain, nerve, and nervous system conditions.",
    iconName: "brain",
    sortOrder: 2,
  },
  {
    name: "Pediatrics",
    slug: "pediatrics",
    description:
      "Healthcare focused on the health and development of children.",
    iconName: "baby",
    sortOrder: 3,
  },
  {
    name: "Dermatology",
    slug: "dermatology",
    description:
      "Care for skin, hair, and nail conditions.",
    iconName: "scan",
    sortOrder: 4,
  },
  {
    name: "Orthopedics",
    slug: "orthopedics",
    description:
      "Treatment and care for bones, joints, muscles, and movement.",
    iconName: "bone",
    sortOrder: 5,
  },
  {
    name: "General Medicine",
    slug: "general-medicine",
    description:
      "General healthcare, health assessments, and common medical conditions.",
    iconName: "stethoscope",
    sortOrder: 6,
  },
];

export const seedDepartments = async (db: Db): Promise<void> => {
  const collection = getDepartmentCollection(db);
  const now = new Date();

  await collection.createIndexes([
    {
      key: { slug: 1 },
      unique: true,
      name: "uniq_departments_slug",
    },
    {
      key: { isActive: 1, sortOrder: 1 },
      name: "idx_departments_active_sortOrder",
    },
  ]);

  for (const department of departments) {
    await collection.updateOne(
      { slug: department.slug },
      {
        $setOnInsert: {
          ...department,
          // Keep the legacy alias for the existing public department API.
          icon: department.iconName,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }

  logEvent("info", "database.seed.departments.completed", {
    departments: departments.length,
  });
};
