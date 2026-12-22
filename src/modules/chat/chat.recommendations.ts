import type { Db } from "mongodb";

import { listPublicDoctors } from "../doctor/doctor.service.ts";

/**
 * Symptom-to-specialist recommendations for the chat assistant. Gemini names
 * the most relevant department in a machine-readable marker at the end of its
 * reply; this module strips the marker and looks up approved, active and
 * profile-completed specialists from that department.
 */

export type RecommendedDoctor = {
  id: string;
  name: string | null;
  specialtyTitle: string;
  department: string;
  profileImagePath: string | null;
  city: string;
  consultationFeeBDT: number;
};

export type DoctorRecommendation = {
  department: string;
  doctors: RecommendedDoctor[];
};

const MAX_RECOMMENDED_DOCTORS = 3;

const DEPARTMENT_MARKER = /\[\[\s*DEPARTMENT\s*:\s*([^\]]*)\]\]/gi;

const normalizeDepartment = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Removes the marker line from the reply and returns the named department. */
export const extractDepartmentMarker = (
  reply: string,
): { message: string; department: string | null } => {
  let marker: string | null = null;

  const message = reply
    .replace(DEPARTMENT_MARKER, (_match, value: string) => {
      if (marker === null) marker = value.trim();
      return "";
    })
    .trim();

  return {
    message,
    department: marker && !/^none$/i.test(marker) ? (marker as string) : null,
  };
};

export const resolveDepartmentName = (
  candidate: string,
  departments: string[],
): string | null => {
  const target = normalizeDepartment(candidate);
  if (!target) return null;

  return (
    departments.find((name) => normalizeDepartment(name) === target) ??
    departments.find((name) => {
      const normalized = normalizeDepartment(name);
      return target.includes(normalized) || normalized.includes(target);
    }) ??
    null
  );
};

// Only used when Gemini returns no usable department marker.
const DEPARTMENT_KEYWORDS: Array<[RegExp, string]> = [
  [
    /\b(heart|chest pain|palpitations?|blood pressure|cardiac)\b/i,
    "Cardiology",
  ],
  [
    /\b(headache|migraine|seizure|stroke|numbness|dizzy|dizziness|memory loss|nerve)\b/i,
    "Neurology",
  ],
  [/\b(child|children|kid|baby|infant|toddler|newborn)\b/i, "Pediatrics"],
  [
    /\b(skin|rash|acne|itch|itching|hair loss|nail|mole|eczema|psoriasis)\b/i,
    "Dermatology",
  ],
  [
    /\b(bone|joint|knee|back pain|fracture|sprain|muscle|shoulder|hip|arthritis)\b/i,
    "Orthopedics",
  ],
  [
    /\b(fever|cough|cold|flu|vomit|nausea|diarrhea|fatigue|pain|sick|illness)\b/i,
    "General Medicine",
  ],
];

const guessDepartment = (
  message: string,
  departments: string[],
): string | null => {
  for (const [pattern, department] of DEPARTMENT_KEYWORDS) {
    if (pattern.test(message)) {
      return resolveDepartmentName(department, departments);
    }
  }
  return null;
};

export const buildDepartmentInstruction = (departments: string[]): string =>
  [
    `If the message describes symptoms or a health concern, identify the single most relevant department from: ${departments.join(", ")}.`,
    "End your reply with exactly one final line in the format [[DEPARTMENT: <department name>]], or [[DEPARTMENT: NONE]] when the message is not about a health concern.",
  ].join(" ");

const getRecommendedDoctors = async (
  db: Db,
  department: string,
): Promise<DoctorRecommendation> => {
  // listPublicDoctors enforces approved + active + profile-completed only.
  const result = await listPublicDoctors(db, {
    page: 1,
    limit: MAX_RECOMMENDED_DOCTORS,
    sort: "experience_desc",
    department,
  });

  const doctors: RecommendedDoctor[] = [];
  for (const doctor of result.data) {
    if (!doctor._id) continue;
    doctors.push({
      id: doctor._id.toHexString(),
      name: doctor.name,
      specialtyTitle: doctor.specialtyTitle,
      department: doctor.department,
      profileImagePath: doctor.profileImagePath ?? null,
      city: doctor.city,
      consultationFeeBDT: doctor.consultationFeeBDT,
    });
  }

  return { department, doctors };
};

/**
 * Splits Gemini's reply into the user-facing message and an optional
 * department recommendation. Returns no recommendation when the reply is not
 * about a health concern.
 */
export const buildDoctorRecommendation = async (
  db: Db,
  userMessage: string,
  reply: string,
  departments: string[],
): Promise<{
  message: string;
  recommendation: DoctorRecommendation | null;
}> => {
  if (departments.length === 0) {
    return { message: reply, recommendation: null };
  }

  const { message, department: marker } = extractDepartmentMarker(reply);

  const department =
    (marker ? resolveDepartmentName(marker, departments) : null) ??
    (marker === null ? guessDepartment(userMessage, departments) : null);

  if (!department) return { message, recommendation: null };

  return {
    message,
    recommendation: await getRecommendedDoctors(db, department),
  };
};
