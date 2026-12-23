import {
  ObjectId,
  type Db,
  type Filter,
  type UpdateFilter,
  type WithId,
} from "mongodb";
import type { DoctorProfile } from "../doctor/doctor.interface.ts";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import { ACTIVE_APPOINTMENT_STATUSES } from "../appointments/appointment.interface.ts";
import { getAppointmentCollection } from "../appointments/appointment.model.ts";
import type {
  ConsultationSlot,
  PublicAvailableSlot,
  PublicAvailableSlotDoctor,
} from "./slot.interface.ts";
import { getSlotCollection } from "./slot.model.ts";
import type {
  AvailableSlotListQuery,
  SlotCreatePayload,
  SlotListQuery,
  SlotUpdatePayload,
} from "./slot.validation.ts";

export type SlotServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class SlotServiceError extends Error {
  statusCode: number;
  code: SlotServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: SlotServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "SlotServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface SlotListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface SlotListResult<T> {
  data: T[];
  meta: SlotListMeta;
}

const BETTER_AUTH_USER_COLLECTION = "user" as const;

type BetterAuthUserNameRecord = {
  _id: ObjectId | string;
  name?: unknown;
};

interface OperatorDoctorContext {
  doctorId: ObjectId;
  clinicAffiliation: string | null;
}

const buildMeta = (
  page: number,
  limit: number,
  total: number,
): SlotListMeta => {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  };
};

const toObjectId = (
  value: string | ObjectId,
  fieldName: string,
): ObjectId => {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value)) {
    return new ObjectId(value);
  }
  throw new SlotServiceError(
    400,
    "VALIDATION_ERROR",
    `Invalid ${fieldName}.`,
  );
};

const toNullableString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * Derives the doctor profile and clinic affiliation from the authenticated
 * user's session. Client-supplied doctorId/clinicAffiliation are never used.
 */
const resolveOperatorDoctor = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<OperatorDoctorContext> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");

  const doctor = await getDoctorProfileCollection(db).findOne(
    { userId },
    {
      projection: {
        _id: 1,
        clinicAffiliation: 1,
        applicationStatus: 1,
        accountStatus: 1,
      },
    },
  );

  if (!doctor) {
    throw new SlotServiceError(
      404,
      "NOT_FOUND",
      "Doctor profile not found.",
    );
  }

  if (doctor.applicationStatus !== "approved" || doctor.accountStatus !== "active") {
    throw new SlotServiceError(
      403,
      "FORBIDDEN",
      "Only approved, active doctor accounts can manage consultation slots.",
    );
  }

  return {
    doctorId: doctor._id,
    clinicAffiliation: toNullableString(doctor.clinicAffiliation),
  };
};

const assertNoOverlap = async (
  db: Db,
  doctorId: ObjectId,
  date: string,
  startTime: string,
  endTime: string,
  excludeSlotId?: ObjectId,
): Promise<void> => {
  const filter: Filter<ConsultationSlot> = {
    doctorId,
    date,
    // Cancelled slots no longer reserve time.
    status: { $ne: "cancelled" },
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
  };

  if (excludeSlotId) {
    filter._id = { $ne: excludeSlotId };
  }

  const overlapping = await getSlotCollection(db).findOne(filter, {
    projection: { _id: 1 },
  });

  if (overlapping) {
    throw new SlotServiceError(
      409,
      "CONFLICT",
      "This time slot overlaps with an existing slot for the same doctor.",
    );
  }
};

const assertSlotNotBooked = async (
  db: Db,
  slot: WithId<ConsultationSlot>,
): Promise<void> => {
  if (slot.status === "booked") {
    throw new SlotServiceError(
      409,
      "CONFLICT",
      "Booked slots cannot be edited or deleted.",
    );
  }

  const activeAppointment = await getAppointmentCollection(db).findOne(
    {
      slotId: slot._id,
      status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
    },
    { projection: { _id: 1 } },
  );

  if (activeAppointment) {
    throw new SlotServiceError(
      409,
      "CONFLICT",
      "Slots with an active appointment cannot be edited or deleted.",
    );
  }
};

export const createSlot = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: SlotCreatePayload,
): Promise<ConsultationSlot> => {
  const doctor = await resolveOperatorDoctor(db, authenticatedUserId);

  await assertNoOverlap(
    db,
    doctor.doctorId,
    payload.date,
    payload.startTime,
    payload.endTime,
  );

  const now = new Date();
  const doc: Omit<ConsultationSlot, "_id"> = {
    doctorId: doctor.doctorId,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
    consultationFeeBDT: payload.consultationFeeBDT,
    mode: payload.mode,
    status: payload.status ?? "available",
    createdAt: now,
    updatedAt: now,
  };

  if (doctor.clinicAffiliation) {
    doc.clinicAffiliation = doctor.clinicAffiliation;
  }

  const result = await getSlotCollection(db).insertOne(doc as ConsultationSlot);
  return { _id: result.insertedId, ...doc };
};

const DHAKA_TIME_ZONE = "Asia/Dhaka";

const dhakaClockFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: DHAKA_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * Current wall-clock minute in `Asia/Dhaka` as a sortable `YYYY-MM-DD HH:mm`
 * key. Slot dates and times use the same zero-padded format, so string
 * comparison is chronological without hard-coding a UTC offset.
 */
const toDhakaMinuteKey = (moment: Date): string => {
  const parts = dhakaClockFormatter.formatToParts(moment);
  const valueOf = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return `${valueOf("year")}-${valueOf("month")}-${valueOf("day")} ${valueOf("hour")}:${valueOf("minute")}`;
};

/**
 * Cancels available slots whose end time has already passed.
 *
 * A slot is only expired when it is still `available` and no appointment
 * references it. Booked slots and slots linked to any existing appointment
 * (even a cancelled one) are never touched. Each write is conditional on the
 * slot still being available, which keeps repeated or concurrent
 * synchronizations idempotent and race-safe with new bookings.
 */
const cancelExpiredUnbookedSlots = async (
  db: Db,
  doctorId: ObjectId,
  now: Date = new Date(),
): Promise<void> => {
  const collection = getSlotCollection(db);

  const availableSlots = await collection
    .find(
      { doctorId, status: "available" },
      { projection: { _id: 1, date: 1, endTime: 1 } },
    )
    .toArray();

  if (availableSlots.length === 0) return;

  const nowMinuteKey = toDhakaMinuteKey(now);
  const expiredSlotIds = availableSlots
    .filter((slot) => nowMinuteKey >= `${slot.date} ${slot.endTime}`)
    .map((slot) => slot._id);

  if (expiredSlotIds.length === 0) return;

  const linkedSlotIds = await getAppointmentCollection(db).distinct("slotId", {
    slotId: { $in: expiredSlotIds },
  });

  const linked = new Set(linkedSlotIds.map((slotId) => slotId.toString()));
  const cancellableSlotIds = expiredSlotIds.filter(
    (slotId) => !linked.has(slotId.toString()),
  );

  if (cancellableSlotIds.length === 0) return;

  await collection.bulkWrite(
    cancellableSlotIds.map((slotId) => ({
      updateOne: {
        filter: { _id: slotId, doctorId, status: "available" },
        update: { $set: { status: "cancelled", updatedAt: now } },
      },
    })),
    { ordered: false },
  );
};

export const listMySlots = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  query: SlotListQuery,
): Promise<SlotListResult<ConsultationSlot>> => {
  const doctor = await resolveOperatorDoctor(db, authenticatedUserId);

  // Expire past unbooked slots before listing so the operator always sees
  // the current availability state.
  await cancelExpiredUnbookedSlots(db, doctor.doctorId);

  const collection = getSlotCollection(db);

  const filter: Filter<ConsultationSlot> = { doctorId: doctor.doctorId };
  if (query.date) filter.date = query.date;
  if (query.mode) filter.mode = query.mode;
  if (query.status) filter.status = query.status;

  const skip = (query.page - 1) * query.limit;

  const [total, data] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ date: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return { data, meta: buildMeta(query.page, query.limit, total) };
};

export const updateMySlot = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  slotId: ObjectId,
  payload: SlotUpdatePayload,
): Promise<ConsultationSlot> => {
  const doctor = await resolveOperatorDoctor(db, authenticatedUserId);
  const collection = getSlotCollection(db);

  const existing = await collection.findOne({
    _id: slotId,
    doctorId: doctor.doctorId,
  });
  if (!existing) {
    throw new SlotServiceError(404, "NOT_FOUND", "Slot not found.");
  }

  await assertSlotNotBooked(db, existing);

  const nextDate = payload.date ?? existing.date;
  const nextStartTime = payload.startTime ?? existing.startTime;
  const nextEndTime = payload.endTime ?? existing.endTime;

  if (nextStartTime >= nextEndTime) {
    throw new SlotServiceError(
      400,
      "VALIDATION_ERROR",
      "Invalid slot time range.",
      ["Field 'endTime' must be after 'startTime'."],
    );
  }

  await assertNoOverlap(
    db,
    doctor.doctorId,
    nextDate,
    nextStartTime,
    nextEndTime,
    existing._id,
  );

  const setFields: Partial<ConsultationSlot> = { updatedAt: new Date() };
  if (payload.date !== undefined) setFields.date = payload.date;
  if (payload.startTime !== undefined) setFields.startTime = payload.startTime;
  if (payload.endTime !== undefined) setFields.endTime = payload.endTime;
  if (payload.consultationFeeBDT !== undefined) {
    setFields.consultationFeeBDT = payload.consultationFeeBDT;
  }
  if (payload.mode !== undefined) setFields.mode = payload.mode;
  if (payload.status !== undefined) setFields.status = payload.status;

  const update: UpdateFilter<ConsultationSlot> = { $set: setFields };

  // Clinic affiliation is always refreshed from the authenticated doctor
  // profile, never from the client payload.
  if (doctor.clinicAffiliation) {
    setFields.clinicAffiliation = doctor.clinicAffiliation;
  } else if (existing.clinicAffiliation !== undefined) {
    update.$unset = { clinicAffiliation: "" };
  }

  const updated = await collection.findOneAndUpdate(
    {
      _id: existing._id,
      doctorId: doctor.doctorId,
      // Conditional write so a concurrent booking cannot be overwritten.
      status: { $ne: "booked" },
    },
    update,
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new SlotServiceError(
      409,
      "CONFLICT",
      "Booked slots cannot be edited.",
    );
  }

  return updated;
};

export const deleteMySlot = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  slotId: ObjectId,
): Promise<{ _id: ObjectId }> => {
  const doctor = await resolveOperatorDoctor(db, authenticatedUserId);
  const collection = getSlotCollection(db);

  const existing = await collection.findOne({
    _id: slotId,
    doctorId: doctor.doctorId,
  });
  if (!existing) {
    throw new SlotServiceError(404, "NOT_FOUND", "Slot not found.");
  }

  await assertSlotNotBooked(db, existing);

  const result = await collection.deleteOne({
    _id: existing._id,
    doctorId: doctor.doctorId,
    // Conditional delete so a concurrent booking cannot remove the slot.
    status: { $ne: "booked" },
  });

  if (result.deletedCount === 0) {
    throw new SlotServiceError(
      409,
      "CONFLICT",
      "Booked slots cannot be deleted.",
    );
  }

  return { _id: existing._id };
};

const resolveDoctorNamesByUserIds = async (
  db: Db,
  userIds: ObjectId[],
): Promise<Map<string, string | null>> => {
  const uniqueIds = Array.from(
    new Map(userIds.map((id) => [id.toString(), id])).values(),
  );
  const nameByUserId = new Map<string, string | null>();

  if (uniqueIds.length === 0) return nameByUserId;

  // Better Auth may store the same id as an ObjectId or a 24-char hex string.
  const idMatchers: Array<ObjectId | string> = uniqueIds.flatMap((id) => [
    id,
    id.toHexString(),
  ]);

  const users = await db
    .collection<BetterAuthUserNameRecord>(BETTER_AUTH_USER_COLLECTION)
    .find({ _id: { $in: idMatchers } }, { projection: { _id: 1, name: 1 } })
    .toArray();

  for (const user of users) {
    nameByUserId.set(user._id.toString(), toNullableString(user.name));
  }

  // Keep explicit nulls for missing names so the response shape is stable.
  for (const id of uniqueIds) {
    const key = id.toString();
    if (!nameByUserId.has(key)) nameByUserId.set(key, null);
  }

  return nameByUserId;
};

/**
 * Public availability for patient booking. Only slots of publicly visible
 * doctors (approved, active, completed profiles) are returned, and only
 * server-controlled fields plus public doctor display data are exposed.
 */
export const listAvailableSlots = async (
  db: Db,
  query: AvailableSlotListQuery,
): Promise<SlotListResult<PublicAvailableSlot>> => {
  const doctorFilter: Filter<DoctorProfile> = {
    applicationStatus: "approved",
    accountStatus: "active",
    profileCompleted: true,
  };
  if (query.doctorId) doctorFilter._id = query.doctorId;
  if (query.department) doctorFilter.department = query.department;

  const doctors = await getDoctorProfileCollection(db)
    .find(doctorFilter, {
      projection: {
        _id: 1,
        userId: 1,
        specialtyTitle: 1,
        department: 1,
        profileImagePath: 1,
        city: 1,
        isVerifiedBadge: 1,
      },
    })
    .toArray();

  if (doctors.length === 0) {
    return {
      data: [],
      meta: buildMeta(query.page, query.limit, 0),
    };
  }

  const doctorById = new Map(
    doctors.map((doctor) => [doctor._id.toString(), doctor]),
  );
  const nameByUserId = await resolveDoctorNamesByUserIds(
    db,
    doctors.map((doctor) => doctor.userId),
  );

  const slotFilter: Filter<ConsultationSlot> = {
    status: "available",
    doctorId: { $in: doctors.map((doctor) => doctor._id) },
  };
  if (query.date) slotFilter.date = query.date;
  if (query.mode) slotFilter.mode = query.mode;

  const collection = getSlotCollection(db);
  const skip = (query.page - 1) * query.limit;

  const [total, slots] = await Promise.all([
    collection.countDocuments(slotFilter),
    collection
      .find(slotFilter)
      .sort({ date: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const data: PublicAvailableSlot[] = slots.map((slot) => {
    const doctor = doctorById.get(slot.doctorId.toString());

    const doctorSummary: PublicAvailableSlotDoctor | null = doctor
      ? {
          _id: doctor._id,
          name: nameByUserId.get(doctor.userId.toString()) ?? null,
          specialtyTitle: doctor.specialtyTitle,
          department: doctor.department,
          profileImagePath: toNullableString(doctor.profileImagePath),
          city: doctor.city,
          isVerifiedBadge: doctor.isVerifiedBadge,
        }
      : null;

    return {
      _id: slot._id,
      doctorId: slot.doctorId,
      clinicAffiliation: toNullableString(slot.clinicAffiliation),
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      consultationFeeBDT: slot.consultationFeeBDT,
      mode: slot.mode,
      status: slot.status,
      doctor: doctorSummary,
    };
  });

  return { data, meta: buildMeta(query.page, query.limit, total) };
};
