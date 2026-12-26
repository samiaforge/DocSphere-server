import {
  ObjectId,
  type AnyBulkWriteOperation,
  type Db,
  type Filter,
  type WithId,
} from "mongodb";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
import { getPaymentCollection } from "../payments/payment.model.ts";
import { getSlotCollection } from "../slot/slot.model.ts";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  type Appointment,
  type AppointmentDoctorSummary,
  type AppointmentPatientActions,
  type AppointmentPatientSummary,
  type AppointmentStatus,
  type AppointmentView,
  type PatientAppointmentView,
} from "./appointment.interface.ts";
import { getAppointmentCollection } from "./appointment.model.ts";
import type {
  AppointmentCreatePayload,
  AppointmentListQuery,
  AppointmentStatusPayload,
} from "./appointment.validation.ts";

export type AppointmentServiceErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INTERNAL_ERROR";

export class AppointmentServiceError extends Error {
  statusCode: number;
  code: AppointmentServiceErrorCode;
  details?: unknown;

  constructor(
    statusCode: number,
    code: AppointmentServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "AppointmentServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface AppointmentListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface AppointmentListResult {
  data: AppointmentView[];
  meta: AppointmentListMeta;
}

export interface PatientAppointmentListResult {
  data: PatientAppointmentView[];
  meta: AppointmentListMeta;
}

const BETTER_AUTH_USER_COLLECTION = "user" as const;

/** Reason tag stored on appointments cancelled by the unpaid-timeout sweep. */
export const UNPAID_TIMEOUT_CANCELLATION_REASON = "unpaid-timeout" as const;

// Public Jitsi Meet deployment used for online consultation rooms. Each
// appointment gets a deterministic room so both sides join the same call.
const JITSI_MEET_BASE_URL = "https://meet.jit.si";

type BetterAuthUserRecord = {
  _id: ObjectId | string;
  name?: unknown;
  email?: unknown;
  image?: unknown;
};

/**
 * Operator-side status transitions. Appointments move forward only:
 * `pending -> in-progress -> completed`. `cancelled` is terminal.
 */
const OPERATOR_STATUS_TRANSITIONS: Record<
  AppointmentStatus,
  AppointmentStatus[]
> = {
  pending: ["in-progress"],
  "in-progress": ["completed"],
  completed: [],
  cancelled: [],
};

const buildMeta = (
  page: number,
  limit: number,
  total: number,
): AppointmentListMeta => {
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
  throw new AppointmentServiceError(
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

const isMongoDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Derives the operator's doctor profile id from the authenticated session.
 */
export const resolveOperatorDoctorId = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
): Promise<ObjectId> => {
  const userId = toObjectId(authenticatedUserId, "authenticated user id");

  const doctor = await getDoctorProfileCollection(db).findOne(
    { userId },
    {
      projection: {
        _id: 1,
        applicationStatus: 1,
        accountStatus: 1,
      },
    },
  );

  if (!doctor) {
    throw new AppointmentServiceError(
      404,
      "NOT_FOUND",
      "Doctor profile not found.",
    );
  }

  if (doctor.applicationStatus !== "approved" || doctor.accountStatus !== "active") {
    throw new AppointmentServiceError(
      403,
      "FORBIDDEN",
      "Only approved, active doctor accounts can manage appointments.",
    );
  }

  return doctor._id;
};

const resolveUserNamesByUserIds = async (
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
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find({ _id: { $in: idMatchers } }, { projection: { _id: 1, name: 1 } })
    .toArray();

  for (const user of users) {
    nameByUserId.set(user._id.toString(), toNullableString(user.name));
  }

  for (const id of uniqueIds) {
    const key = id.toString();
    if (!nameByUserId.has(key)) nameByUserId.set(key, null);
  }

  return nameByUserId;
};

const resolvePatientSummaries = async (
  db: Db,
  patientUserIds: ObjectId[],
): Promise<Map<string, AppointmentPatientSummary>> => {
  const uniqueIds = Array.from(
    new Map(patientUserIds.map((id) => [id.toString(), id])).values(),
  );
  const summaryById = new Map<string, AppointmentPatientSummary>();

  if (uniqueIds.length === 0) return summaryById;

  const idMatchers: Array<ObjectId | string> = uniqueIds.flatMap((id) => [
    id,
    id.toHexString(),
  ]);

  const users = await db
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find(
      { _id: { $in: idMatchers } },
      { projection: { _id: 1, name: 1, email: 1, image: 1 } },
    )
    .toArray();

  for (const user of users) {
    summaryById.set(user._id.toString(), {
      name: toNullableString(user.name),
      email: toNullableString(user.email),
      profileImage: toNullableString(user.image),
    });
  }

  for (const id of uniqueIds) {
    const key = id.toString();
    if (!summaryById.has(key)) {
      summaryById.set(key, {
        name: null,
        email: null,
        profileImage: null,
      });
    }
  }

  return summaryById;
};

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Finds Better Auth users whose name or email matches the search term and
 * returns their ids in the ObjectId form stored on appointments.
 */
const resolvePatientUserIdsMatchingSearch = async (
  db: Db,
  search: string,
): Promise<ObjectId[]> => {
  const pattern = new RegExp(escapeRegExp(search), "i");

  const users = await db
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find(
      { $or: [{ name: pattern }, { email: pattern }] },
      { projection: { _id: 1 } },
    )
    .toArray();

  const ids = new Map<string, ObjectId>();
  for (const user of users) {
    if (user._id instanceof ObjectId) {
      ids.set(user._id.toHexString(), user._id);
    } else if (/^[0-9a-fA-F]{24}$/.test(user._id)) {
      ids.set(user._id, new ObjectId(user._id));
    }
  }

  return [...ids.values()];
};

/**
 * Finds doctor profiles whose linked Better Auth user name matches the search
 * term and returns the doctor profile ids stored on appointments.
 */
const resolveDoctorIdsMatchingSearch = async (
  db: Db,
  search: string,
): Promise<ObjectId[]> => {
  const pattern = new RegExp(escapeRegExp(search), "i");

  const users = await db
    .collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION)
    .find({ name: pattern }, { projection: { _id: 1 } })
    .toArray();

  // Doctor profiles store `userId` as an ObjectId, while Better Auth may keep
  // the same id as a string, so normalize both forms before matching.
  const userIds = new Map<string, ObjectId>();
  for (const user of users) {
    if (user._id instanceof ObjectId) {
      userIds.set(user._id.toHexString(), user._id);
    } else if (/^[0-9a-fA-F]{24}$/.test(user._id)) {
      userIds.set(user._id.toLowerCase(), new ObjectId(user._id));
    }
  }

  if (userIds.size === 0) return [];

  const doctors = await getDoctorProfileCollection(db)
    .find(
      { userId: { $in: [...userIds.values()] } },
      { projection: { _id: 1 } },
    )
    .toArray();

  return doctors.map((doctor) => doctor._id);
};

const resolveDoctorSummaries = async (
  db: Db,
  doctorIds: ObjectId[],
): Promise<Map<string, AppointmentDoctorSummary>> => {
  const uniqueIds = Array.from(
    new Map(doctorIds.map((id) => [id.toString(), id])).values(),
  );
  const summaryById = new Map<string, AppointmentDoctorSummary>();

  if (uniqueIds.length === 0) return summaryById;

  const doctors = await getDoctorProfileCollection(db)
    .find(
      { _id: { $in: uniqueIds } },
      {
        projection: {
          _id: 1,
          userId: 1,
          specialtyTitle: 1,
          department: 1,
          profileImagePath: 1,
          city: 1,
          clinicAffiliation: 1,
        },
      },
    )
    .toArray();

  const nameByUserId = await resolveUserNamesByUserIds(
    db,
    doctors.map((doctor) => doctor.userId),
  );

  for (const doctor of doctors) {
    summaryById.set(doctor._id.toString(), {
      _id: doctor._id,
      name: nameByUserId.get(doctor.userId.toString()) ?? null,
      specialtyTitle: doctor.specialtyTitle,
      department: doctor.department,
      profileImagePath: toNullableString(doctor.profileImagePath),
      city: doctor.city,
      clinicAffiliation: toNullableString(doctor.clinicAffiliation),
    });
  }

  return summaryById;
};

const toAppointmentView = (
  appointment: WithId<Appointment>,
  doctor: AppointmentDoctorSummary | null,
  patient?: AppointmentPatientSummary,
): AppointmentView => {
  const {
    _id,
    patientPhoneNumber,
    reasonForVisit,
    medicalHistory,
    ...rest
  } = appointment;
  const view: AppointmentView = {
    ...rest,
    _id,
    // Appointments created before payment tracking have no stored value.
    paymentStatus: rest.paymentStatus ?? "unpaid",
    patientPhoneNumber: toNullableString(patientPhoneNumber),
    // Legacy appointments stored the visit reason in `notes`.
    reasonForVisit:
      toNullableString(reasonForVisit) ?? toNullableString(rest.notes),
    medicalHistory: Array.isArray(medicalHistory) ? medicalHistory : [],
    meetingUrl: toMeetingUrl(appointment),
    doctor,
  };
  if (patient) view.patient = patient;
  return view;
};

const buildAppointmentViews = async (
  db: Db,
  appointments: Array<WithId<Appointment>>,
  options: { includePatient?: boolean } = {},
): Promise<AppointmentView[]> => {
  const doctorById = await resolveDoctorSummaries(
    db,
    appointments.map((appointment) => appointment.doctorId),
  );
  const patientById = options.includePatient
    ? await resolvePatientSummaries(
        db,
        appointments.map((appointment) => appointment.patientUserId),
      )
    : new Map<string, AppointmentPatientSummary>();

  return appointments.map((appointment) =>
    toAppointmentView(
      appointment,
      doctorById.get(appointment.doctorId.toString()) ?? null,
      options.includePatient
        ? patientById.get(appointment.patientUserId.toString())
        : undefined,
    ),
  );
};

/**
 * Room URL for an online consultation. In-person appointments never get one,
 * and unpaid appointments are excluded so Join only appears once the persisted
 * payment status is `paid`.
 */
const toMeetingUrl = (appointment: WithId<Appointment>): string | null => {
  const paymentStatus = appointment.paymentStatus ?? "unpaid";
  const isTerminal =
    appointment.status === "completed" || appointment.status === "cancelled";
  if (paymentStatus !== "paid" || appointment.mode !== "online" || isTerminal) {
    return null;
  }
  return `${JITSI_MEET_BASE_URL}/docsphere-${appointment._id.toHexString()}`;
};

const toPatientActions = (
  appointment: WithId<Appointment>,
  meetingUrl: string | null,
): AppointmentPatientActions => {
  const paymentStatus = appointment.paymentStatus ?? "unpaid";
  const isTerminal =
    appointment.status === "completed" || appointment.status === "cancelled";

  return {
    canPay: paymentStatus === "unpaid" && !isTerminal,
    canCancel: appointment.status === "pending",
    canJoin: meetingUrl !== null && !isTerminal,
  };
};

const buildPatientAppointmentViews = async (
  db: Db,
  appointments: Array<WithId<Appointment>>,
  options: { includePatient?: boolean } = {},
): Promise<PatientAppointmentView[]> => {
  const views = await buildAppointmentViews(db, appointments, options);

  return appointments.map((appointment, index) => {
    const meetingUrl = toMeetingUrl(appointment);
    return {
      ...views[index],
      meetingUrl,
      actions: toPatientActions(appointment, meetingUrl),
    };
  });
};

/**
 * Releases a booked slot only when no other active appointment holds it.
 * Shared by manual patient cancellation and the unpaid-timeout sweep.
 */
const releaseSlotIfUnused = async (
  db: Db,
  slotId: ObjectId,
  excludedAppointmentId?: ObjectId,
  now: Date = new Date(),
): Promise<void> => {
  const otherActiveAppointment = await getAppointmentCollection(db).findOne(
    {
      slotId,
      ...(excludedAppointmentId ? { _id: { $ne: excludedAppointmentId } } : {}),
      status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
    },
    { projection: { _id: 1 } },
  );

  if (!otherActiveAppointment) {
    await getSlotCollection(db).updateOne(
      { _id: slotId, status: "booked" },
      { $set: { status: "available", updatedAt: now } },
    );
  }
};

/**
 * Books a consultation slot for the authenticated patient.
 *
 * Double-booking is prevented in three layers:
 * 1. The slot must still be `available`.
 * 2. No active appointment (pending or in-progress) may exist for the same
 *    doctor, date and overlapping time range.
 * 3. The slot is reserved with an atomic conditional update before the
 *    appointment is inserted, so concurrent requests cannot both win.
 */
export const createAppointment = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  payload: AppointmentCreatePayload,
): Promise<AppointmentView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  const slots = getSlotCollection(db);
  const appointments = getAppointmentCollection(db);

  const slot = await slots.findOne({ _id: payload.slotId });
  if (!slot) {
    throw new AppointmentServiceError(404, "NOT_FOUND", "Slot not found.");
  }

  if (slot.status !== "available") {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "This slot is no longer available for booking.",
    );
  }

  // Explicit double-booking guard: same doctor, date and overlapping time
  // slot with an active status.
  const conflictingAppointment = await appointments.findOne(
    {
      doctorId: slot.doctorId,
      date: slot.date,
      status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
      startTime: { $lt: slot.endTime },
      endTime: { $gt: slot.startTime },
    },
    { projection: { _id: 1 } },
  );

  if (conflictingAppointment) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "This time slot has already been booked.",
    );
  }

  const now = new Date();

  const reservedSlot = await slots.findOneAndUpdate(
    { _id: slot._id, status: "available" },
    { $set: { status: "booked", updatedAt: now } },
    { returnDocument: "after" },
  );

  if (!reservedSlot) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "This slot is no longer available for booking.",
    );
  }

  const doc: Omit<Appointment, "_id"> = {
    patientUserId,
    doctorId: slot.doctorId,
    slotId: slot._id,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    mode: slot.mode,
    consultationFeeBDT: slot.consultationFeeBDT,
    status: "pending",
    paymentStatus: "unpaid",
    patientPhoneNumber: payload.patientPhoneNumber,
    reasonForVisit: payload.reasonForVisit,
    createdAt: now,
    updatedAt: now,
  };
  if (slot.clinicAffiliation !== undefined) {
    doc.clinicAffiliation = slot.clinicAffiliation;
  }
  if (payload.medicalHistory && payload.medicalHistory.length > 0) {
    doc.medicalHistory = payload.medicalHistory.map((document) => ({
      url: document.url,
      ...(document.fileName !== undefined
        ? { fileName: document.fileName }
        : {}),
      ...(document.mimeType !== undefined
        ? { mimeType: document.mimeType }
        : {}),
      uploadedAt: now,
    }));
  }

  try {
    const result = await appointments.insertOne(doc as Appointment);
    const appointment: WithId<Appointment> = {
      _id: result.insertedId,
      ...doc,
    };
    const [view] = await buildAppointmentViews(db, [appointment]);
    return view;
  } catch (error) {
    // Release the reservation so the slot stays bookable after a failed write.
    await slots.updateOne(
      { _id: slot._id, status: "booked" },
      { $set: { status: "available", updatedAt: new Date() } },
    );

    if (isMongoDuplicateKeyError(error)) {
      throw new AppointmentServiceError(
        409,
        "CONFLICT",
        "This time slot has already been booked.",
      );
    }
    throw error;
  }
};

export const listMyAppointments = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  query: AppointmentListQuery,
): Promise<PatientAppointmentListResult> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  await runAppointmentStatusSweep(db);

  const collection = getAppointmentCollection(db);

  const filter: Filter<Appointment> = { patientUserId };
  if (query.status) filter.status = query.status;
  if (query.date) filter.date = query.date;
  if (query.search) {
    const pattern = new RegExp(escapeRegExp(query.search), "i");
    const doctorIds = await resolveDoctorIdsMatchingSearch(db, query.search);
    filter.$or = [
      { doctorId: { $in: doctorIds } },
      { reasonForVisit: pattern },
      { notes: pattern },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [total, appointments] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    data: await buildPatientAppointmentViews(db, appointments),
    meta: buildMeta(query.page, query.limit, total),
  };
};

/**
 * Fetches one appointment owned by the authenticated patient, including the
 * joined patient and doctor display data needed for the payment summary.
 * Non-owned or non-existent appointments are reported as 404 so a patient
 * cannot probe another patient's booking.
 */
export const getMyAppointmentById = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PatientAppointmentView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  await runAppointmentStatusSweep(db);

  const appointment = await getAppointmentCollection(db).findOne({
    _id: appointmentId,
    patientUserId,
  });
  if (!appointment) {
    throw new AppointmentServiceError(
      404,
      "NOT_FOUND",
      "Appointment not found.",
    );
  }

  const [view] = await buildPatientAppointmentViews(db, [appointment], {
    includePatient: true,
  });
  return view;
};

const DHAKA_TIME_ZONE = "Asia/Dhaka";

/**
 * Forward-only order of appointment statuses. Automatic time-based
 * synchronization must never move an appointment backwards (for example from
 * `completed` back to `in-progress`).
 */
const APPOINTMENT_STATUS_ORDER: Record<AppointmentStatus, number> = {
  pending: 0,
  "in-progress": 1,
  completed: 2,
  cancelled: 3,
};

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
 * key. Appointment dates and times use the same zero-padded format, so string
 * comparison is chronological without hard-coding a UTC offset.
 */
const toDhakaMinuteKey = (moment: Date): string => {
  const parts = dhakaClockFormatter.formatToParts(moment);
  const valueOf = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return `${valueOf("year")}-${valueOf("month")}-${valueOf("day")} ${valueOf("hour")}:${valueOf("minute")}`;
};

/**
 * Status implied by the booked slot clock:
 * - before `startTime`: `pending`
 * - from `startTime` until `endTime`: `in-progress`
 * - at or after `endTime`: `completed`
 */
const resolveTimeBasedStatus = (
  appointment: Pick<Appointment, "date" | "startTime" | "endTime">,
  nowMinuteKey: string,
): AppointmentStatus => {
  const startKey = `${appointment.date} ${appointment.startTime}`;
  const endKey = `${appointment.date} ${appointment.endTime}`;

  if (nowMinuteKey >= endKey) return "completed";
  if (nowMinuteKey >= startKey) return "in-progress";
  return "pending";
};

/**
 * Persists time-based status transitions (`pending -> in-progress -> completed`)
 * for **paid** appointments only. Unpaid appointments are never advanced by the
 * clock; they are cancelled at their start time by
 * `cancelUnpaidAppointmentsAtStartTime` instead.
 *
 * Each write is conditional on the status and payment status that were read and
 * only advances forward, which makes repeated or concurrent sweeps idempotent.
 */
export const syncPaidAppointmentStatuses = async (
  db: Db,
  options: { doctorId?: ObjectId; now?: Date } = {},
): Promise<void> => {
  const { doctorId, now = new Date() } = options;
  const collection = getAppointmentCollection(db);

  const filter: Filter<Appointment> = {
    status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
    paymentStatus: "paid",
  };
  if (doctorId) filter.doctorId = doctorId;

  const appointments = await collection
    .find(filter, {
      projection: {
        _id: 1,
        doctorId: 1,
        date: 1,
        startTime: 1,
        endTime: 1,
        status: 1,
      },
    })
    .toArray();

  if (appointments.length === 0) return;

  const nowMinuteKey = toDhakaMinuteKey(now);
  const operations: AnyBulkWriteOperation<Appointment>[] = [];

  for (const appointment of appointments) {
    const nextStatus = resolveTimeBasedStatus(appointment, nowMinuteKey);

    if (
      APPOINTMENT_STATUS_ORDER[nextStatus] <=
      APPOINTMENT_STATUS_ORDER[appointment.status]
    ) {
      continue;
    }

    operations.push({
      updateOne: {
        filter: {
          _id: appointment._id,
          doctorId: appointment.doctorId,
          status: appointment.status,
          paymentStatus: "paid",
        },
        update: { $set: { status: nextStatus, updatedAt: now } },
      },
    });
  }

  if (operations.length === 0) return;

  await collection.bulkWrite(operations, { ordered: false });
};

/**
 * Cancels every active (`pending`/`in-progress`), `unpaid` appointment whose
 * scheduled start time has been reached. Payment status is left as `unpaid` and
 * no refund is triggered; the reserved slot is released for re-booking.
 *
 * Race safety with payment callbacks:
 * - Each cancellation update is conditional on an active status and an
 *   unpaid/missing `paymentStatus`, so a callback that marks the appointment
 *   paid first always wins.
 * - Before cancelling, verified `paid` payment records are checked so a payment
 *   that succeeded between reading the appointment and cancelling it is never
 *   cancelled. If the callback later arrives for an appointment this sweep
 *   already cancelled, `markAppointmentPaid` restores it.
 */
export const cancelUnpaidAppointmentsAtStartTime = async (
  db: Db,
  now: Date = new Date(),
): Promise<number> => {
  const collection = getAppointmentCollection(db);
  const nowMinuteKey = toDhakaMinuteKey(now);

  const expiredUnpaid = await collection
    .find(
      {
        status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
        $or: [
          { paymentStatus: "unpaid" },
          { paymentStatus: { $exists: false } },
        ],
        $expr: {
          $and: [
            { $eq: [{ $type: "$date" }, "string"] },
            { $eq: [{ $type: "$startTime" }, "string"] },
            {
              $lte: [
                { $concat: ["$date", " ", "$startTime"] },
                nowMinuteKey,
              ],
            },
          ],
        },
      },
      {
        projection: {
          _id: 1,
          slotId: 1,
          date: 1,
          startTime: 1,
          paymentStatus: 1,
        },
      },
    )
    .toArray();

  if (expiredUnpaid.length === 0) return 0;

  const paidPayments = await getPaymentCollection(db)
    .find(
      {
        status: "paid",
        bookingId: { $in: expiredUnpaid.map((appointment) => appointment._id) },
      },
      { projection: { bookingId: 1 } },
    )
    .toArray();
  const paidBookingIds = new Set(
    paidPayments.map((payment) => payment.bookingId.toString()),
  );

  let cancelledCount = 0;

  for (const appointment of expiredUnpaid) {
    const unpaidGuard = {
      _id: appointment._id,
      status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
      $or: [
        { paymentStatus: "unpaid" as const },
        { paymentStatus: { $exists: false } },
      ],
    };

    if (paidBookingIds.has(appointment._id.toString())) {
      // A verified payment exists: align the appointment rather than cancelling.
      await collection.updateOne(unpaidGuard, {
        $set: { paymentStatus: "paid", updatedAt: now },
      });
      continue;
    }

    const cancelled = await collection.findOneAndUpdate(
      unpaidGuard,
      {
        $set: {
          status: "cancelled",
          cancellationReason: UNPAID_TIMEOUT_CANCELLATION_REASON,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );

    if (!cancelled) continue;

    cancelledCount += 1;
    await releaseSlotIfUnused(db, appointment.slotId, appointment._id, now);
  }

  return cancelledCount;
};

/**
 * Single server-side sweep used by both the background scheduler and request
 * paths, so dashboards observe the same persisted statuses.
 */
export const runAppointmentStatusSweep = async (
  db: Db,
  now: Date = new Date(),
): Promise<number> => {
  const cancelledCount = await cancelUnpaidAppointmentsAtStartTime(db, now);
  await syncPaidAppointmentStatuses(db, { now });
  return cancelledCount;
};

export const listDoctorAppointments = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  query: AppointmentListQuery,
): Promise<AppointmentListResult> => {
  const doctorId = await resolveOperatorDoctorId(db, authenticatedUserId);

  // Keep the queue in sync with the real slot clock before reading rows.
  await runAppointmentStatusSweep(db);

  const collection = getAppointmentCollection(db);

  const filter: Filter<Appointment> = { doctorId };
  if (query.status) filter.status = query.status;
  if (query.date) filter.date = query.date;
  if (query.search) {
    const pattern = new RegExp(escapeRegExp(query.search), "i");
    const patientUserIds = await resolvePatientUserIdsMatchingSearch(
      db,
      query.search,
    );
    filter.$or = [
      { patientUserId: { $in: patientUserIds } },
      { patientPhoneNumber: pattern },
      { reasonForVisit: pattern },
      { notes: pattern },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [total, appointments] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ date: 1, startTime: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    data: await buildAppointmentViews(db, appointments, {
      includePatient: true,
    }),
    meta: buildMeta(query.page, query.limit, total),
  };
};

/**
 * Platform-wide appointment listing for the Admin Dashboard. Matches patient
 * name/email and doctor name/department, and includes both joined summaries.
 */
export const listAllAppointmentsForAdmin = async (
  db: Db,
  query: AppointmentListQuery,
): Promise<AppointmentListResult> => {
  await runAppointmentStatusSweep(db);

  const collection = getAppointmentCollection(db);

  const filter: Filter<Appointment> = {};
  if (query.status) filter.status = query.status;
  if (query.date) filter.date = query.date;
  if (query.search) {
    const pattern = new RegExp(escapeRegExp(query.search), "i");
    const [patientUserIds, doctorIdsByName, doctorsByDepartment] =
      await Promise.all([
        resolvePatientUserIdsMatchingSearch(db, query.search),
        resolveDoctorIdsMatchingSearch(db, query.search),
        getDoctorProfileCollection(db)
          .find({ department: pattern }, { projection: { _id: 1 } })
          .toArray(),
      ]);

    const doctorIds = new Map<string, ObjectId>();
    for (const doctorId of doctorIdsByName) {
      doctorIds.set(doctorId.toHexString(), doctorId);
    }
    for (const doctor of doctorsByDepartment) {
      doctorIds.set(doctor._id.toHexString(), doctor._id);
    }

    filter.$or = [
      { patientUserId: { $in: patientUserIds } },
      { doctorId: { $in: [...doctorIds.values()] } },
    ];
  }

  const skip = (query.page - 1) * query.limit;

  const [total, appointments] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    data: await buildAppointmentViews(db, appointments, {
      includePatient: true,
    }),
    meta: buildMeta(query.page, query.limit, total),
  };
};

export const updateAppointmentStatus = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
  payload: AppointmentStatusPayload,
): Promise<AppointmentView> => {
  const doctorId = await resolveOperatorDoctorId(db, authenticatedUserId);
  const collection = getAppointmentCollection(db);

  const appointment = await collection.findOne({
    _id: appointmentId,
    doctorId,
  });
  if (!appointment) {
    throw new AppointmentServiceError(
      404,
      "NOT_FOUND",
      "Appointment not found.",
    );
  }

  if (
    (appointment.paymentStatus ?? "unpaid") !== "paid" &&
    (payload.status === "in-progress" || payload.status === "completed")
  ) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Unpaid appointments cannot be moved to in-progress or completed.",
    );
  }

  const allowedNextStatuses =
    OPERATOR_STATUS_TRANSITIONS[appointment.status] ?? [];
  if (!allowedNextStatuses.includes(payload.status)) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      `Cannot change appointment status from '${appointment.status}' to '${payload.status}'.`,
    );
  }

  try {
    const updated = await collection.findOneAndUpdate(
      { _id: appointmentId, doctorId, status: appointment.status },
      { $set: { status: payload.status, updatedAt: new Date() } },
      { returnDocument: "after" },
    );

    if (!updated) {
      throw new AppointmentServiceError(
        409,
        "CONFLICT",
        "Appointment status was changed by another request. Please refresh and try again.",
      );
    }

    const [view] = await buildAppointmentViews(db, [updated], {
      includePatient: true,
    });
    return view;
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      throw new AppointmentServiceError(
        409,
        "CONFLICT",
        "This time slot has already been booked.",
      );
    }
    throw error;
  }
};

/**
 * Cancels a pending appointment owned by the authenticated patient and
 * releases its slot for other patients.
 */
export const cancelMyAppointment = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PatientAppointmentView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  const collection = getAppointmentCollection(db);

  const appointment = await collection.findOne({
    _id: appointmentId,
    patientUserId,
  });
  if (!appointment) {
    throw new AppointmentServiceError(
      404,
      "NOT_FOUND",
      "Appointment not found.",
    );
  }

  if (appointment.status !== "pending") {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Only pending appointments can be cancelled.",
    );
  }

  const cancelled = await collection.findOneAndUpdate(
    { _id: appointmentId, patientUserId, status: "pending" },
    { $set: { status: "cancelled", updatedAt: new Date() } },
    { returnDocument: "after" },
  );

  if (!cancelled) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Only pending appointments can be cancelled.",
    );
  }

  // Release the slot unless another active appointment still holds it.
  await releaseSlotIfUnused(db, appointment.slotId, appointmentId);

  const [view] = await buildPatientAppointmentViews(db, [cancelled]);
  return view;
};

/**
 * Completes payment for an unpaid appointment owned by the authenticated
 * patient. The payment state lives on the appointment document, so a payment
 * gateway can later perform the same persisted transition.
 */
export const payAppointment = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  appointmentId: ObjectId,
): Promise<PatientAppointmentView> => {
  const patientUserId = toObjectId(
    authenticatedUserId,
    "authenticated user id",
  );
  const collection = getAppointmentCollection(db);

  const appointment = await collection.findOne({
    _id: appointmentId,
    patientUserId,
  });
  if (!appointment) {
    throw new AppointmentServiceError(
      404,
      "NOT_FOUND",
      "Appointment not found.",
    );
  }

  const paymentStatus = appointment.paymentStatus ?? "unpaid";
  if (paymentStatus === "paid") {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Appointment is already paid.",
    );
  }
  if (paymentStatus === "refunded") {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Refunded appointments cannot be paid again.",
    );
  }
  if (
    appointment.status === "cancelled" ||
    appointment.status === "completed"
  ) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Only active appointments can be paid.",
    );
  }

  const paid = await collection.findOneAndUpdate(
    {
      _id: appointmentId,
      patientUserId,
      status: { $nin: ["cancelled", "completed"] },
      $or: [
        { paymentStatus: "unpaid" },
        { paymentStatus: { $exists: false } },
      ],
    },
    { $set: { paymentStatus: "paid", updatedAt: new Date() } },
    { returnDocument: "after" },
  );

  if (!paid) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Appointment payment could not be completed. Please refresh and try again.",
    );
  }

  const [view] = await buildPatientAppointmentViews(db, [paid]);
  return view;
};
