import { ObjectId, type Db, type WithId } from "mongodb";
import type { DoctorProfile } from "../doctor/doctor.interface.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import type {
  SavedSpecialist,
  SavedSpecialistView,
} from "./saved-specialist.interface.ts";
import { getSavedSpecialistCollection } from "./saved-specialist.model.ts";

export type SavedSpecialistServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export class SavedSpecialistServiceError extends Error {
  statusCode: number;
  code: SavedSpecialistServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: SavedSpecialistServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "SavedSpecialistServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const BETTER_AUTH_USER_COLLECTION = "user" as const;

type BetterAuthUserRecord = {
  _id: ObjectId | string;
  name?: unknown;
};

const toObjectId = (value: string | ObjectId, fieldName: string): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw new SavedSpecialistServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

/**
 * Only publicly visible specialists can be saved. The same visibility gate is
 * used by the public doctor details endpoint, so a saved bookmark always links
 * to a page a patient can actually open.
 */
const findPublicDoctor = async (
  db: Db,
  doctorId: ObjectId,
): Promise<WithId<DoctorProfile>> => {
  const doctor = await getDoctorProfileCollection(db).findOne({
    _id: doctorId,
    applicationStatus: "approved",
    accountStatus: "active",
    profileCompleted: true,
  });

  if (!doctor) {
    throw new SavedSpecialistServiceError(
      404,
      "NOT_FOUND",
      "Specialist not found.",
    );
  }

  return doctor;
};

/**
 * Resolves doctor display names from the linked Better Auth user documents.
 * User ids are stored as ObjectIds by the adapter but older data can keep the
 * 24-char hex string form, so both are matched.
 */
const resolveUserNames = async (
  db: Db,
  userIds: ObjectId[],
): Promise<Map<string, string | null>> => {
  const uniqueIds = [...new Map(userIds.map((id) => [id.toString(), id])).values()];
  const nameByUserId = new Map<string, string | null>();

  if (uniqueIds.length === 0) return nameByUserId;

  const idMatchers: Array<ObjectId | string> = uniqueIds.flatMap((id) => [
    id,
    id.toHexString(),
  ]);

  const users = await db
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find({ _id: { $in: idMatchers } }, { projection: { _id: 1, name: 1 } })
    .toArray();

  for (const user of users) {
    nameByUserId.set(
      user._id.toString(),
      typeof user.name === "string" && user.name.trim().length > 0
        ? user.name
        : null,
    );
  }

  return nameByUserId;
};

/**
 * Joins saved bookmarks with public doctor profile data. Bookmarks whose
 * specialist is no longer publicly visible are omitted rather than exposed.
 */
const buildSavedSpecialistViews = async (
  db: Db,
  records: Array<WithId<SavedSpecialist>>,
): Promise<SavedSpecialistView[]> => {
  if (records.length === 0) return [];

  const doctorIds = records.map((record) => record.doctorId);
  const doctors = await getDoctorProfileCollection(db)
    .find({
      _id: { $in: doctorIds },
      applicationStatus: "approved",
      accountStatus: "active",
      profileCompleted: true,
    })
    .toArray();

  const doctorById = new Map(
    doctors.map((doctor) => [doctor._id.toString(), doctor]),
  );
  const nameByUserId = await resolveUserNames(
    db,
    doctors.map((doctor) => doctor.userId),
  );

  return records.flatMap((record) => {
    const doctor = doctorById.get(record.doctorId.toString());
    if (!doctor) return [];

    return [
      {
        doctorId: doctor._id.toString(),
        name: nameByUserId.get(doctor.userId.toString()) ?? null,
        specialtyTitle: doctor.specialtyTitle,
        department: doctor.department,
        profileImagePath: doctor.profileImagePath ?? null,
        city: doctor.city,
        clinicAffiliation: doctor.clinicAffiliation ?? null,
        consultationFeeBDT: doctor.consultationFeeBDT,
        isVerifiedBadge: doctor.isVerifiedBadge,
        savedAt: record.createdAt,
      },
    ];
  });
};

const isDuplicateKeyError = (
  error: unknown,
): error is { code: number } => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
};

/** Lists the authenticated patient's saved specialists, newest first. */
export const listMySavedSpecialists = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<SavedSpecialistView[]> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );

  const records = await getSavedSpecialistCollection(db)
    .find({ patientUserId })
    .sort({ createdAt: -1, _id: -1 })
    .toArray();

  return buildSavedSpecialistViews(db, records);
};

/** Whether the authenticated patient has saved a given specialist. */
export const getSavedSpecialistStatus = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  doctorId: ObjectId,
): Promise<boolean> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );

  const saved = await getSavedSpecialistCollection(db).findOne(
    { patientUserId, doctorId },
    { projection: { _id: 1 } },
  );

  return saved !== null;
};

/**
 * Saves a specialist for the authenticated patient. Repeating the request is
 * idempotent: the existing bookmark is returned and the unique index protects
 * against concurrent duplicates.
 */
export const saveSpecialist = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  doctorId: ObjectId,
): Promise<SavedSpecialistView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  await findPublicDoctor(db, doctorId);

  const collection = getSavedSpecialistCollection(db);
  const existing = await collection.findOne({ patientUserId, doctorId });
  if (existing) {
    const [view] = await buildSavedSpecialistViews(db, [existing]);
    return view;
  }

  const now = new Date();
  try {
    const result = await collection.insertOne({
      patientUserId,
      doctorId,
      createdAt: now,
    });
    const [view] = await buildSavedSpecialistViews(db, [
      { _id: result.insertedId, patientUserId, doctorId, createdAt: now },
    ]);
    return view;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const saved = await collection.findOne({ patientUserId, doctorId });
      if (saved) {
        const [view] = await buildSavedSpecialistViews(db, [saved]);
        return view;
      }
    }
    throw error;
  }
};

/**
 * Removes a bookmark owned by the authenticated patient. The query always
 * includes `patientUserId`, so patients cannot unsave anyone else's entries.
 */
export const unsaveSpecialist = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  doctorId: ObjectId,
): Promise<void> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );

  await getSavedSpecialistCollection(db).deleteOne({
    patientUserId,
    doctorId,
  });
};
