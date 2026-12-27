import { ObjectId, type Db, type Filter, type WithId } from "mongodb";
import { getDoctorProfileCollection } from "../doctor/doctor.model.ts";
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
import {
  computedAppointmentStatusExpression,
  resolveAppointmentStatus,
  toDhakaMinuteKey,
} from "./appointment.status.ts";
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

/**
 * Room URL for an online consultation. In-person appointments never get one,
 * and unpaid appointments are excluded so Join only appears once the persisted
 * payment status is `paid`.
 */
const toMeetingUrl = (view: AppointmentView): string | null => {
  const isTerminal =
    view.status === "completed" || view.status === "cancelled";
  if (
    view.paymentStatus !== "paid" ||
    view.mode !== "online" ||
    isTerminal
  ) {
    return null;
  }
  return `${JITSI_MEET_BASE_URL}/docsphere-${view._id.toHexString()}`;
};

const toPatientActions = (view: AppointmentView): AppointmentPatientActions => {
  const isTerminal =
    view.status === "completed" || view.status === "cancelled";

  return {
    canPay: view.paymentStatus === "unpaid" && !isTerminal,
    canCancel: view.status === "pending",
    canJoin: view.meetingUrl !== null && !isTerminal,
  };
};

const toAppointmentView = (
  appointment: WithId<Appointment>,
  doctor: AppointmentDoctorSummary | null,
  nowMinuteKey: string,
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
    // Derived from the slot clock and payment state on every API read.
    status: resolveAppointmentStatus(appointment, nowMinuteKey),
    // Appointments created before payment tracking have no stored value.
    paymentStatus: rest.paymentStatus ?? "unpaid",
    patientPhoneNumber: toNullableString(patientPhoneNumber),
    // Legacy appointments stored the visit reason in `notes`.
    reasonForVisit:
      toNullableString(reasonForVisit) ?? toNullableString(rest.notes),
    medicalHistory: Array.isArray(medicalHistory) ? medicalHistory : [],
    meetingUrl: null,
    doctor,
  };
  view.meetingUrl = toMeetingUrl(view);
  if (patient) view.patient = patient;
  return view;
};

const buildAppointmentViews = async (
  db: Db,
  appointments: Array<WithId<Appointment>>,
  nowMinuteKey: string,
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
      nowMinuteKey,
      options.includePatient
        ? patientById.get(appointment.patientUserId.toString())
        : undefined,
    ),
  );
};

const buildPatientAppointmentViews = async (
  db: Db,
  appointments: Array<WithId<Appointment>>,
  nowMinuteKey: string,
  options: { includePatient?: boolean } = {},
): Promise<PatientAppointmentView[]> => {
  const views = await buildAppointmentViews(
    db,
    appointments,
    nowMinuteKey,
    options,
  );

  return views.map((view) => ({
    ...view,
    actions: toPatientActions(view),
  }));
};

/**
 * Releases a booked slot only when no other active appointment holds it.
 * Used by manual patient cancellation.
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
 * Queries appointments using the status derived at read time, so status
 * filters and pagination totals match the status returned in each API row.
 */
const listAppointmentsWithComputedStatus = async (
  db: Db,
  filter: Filter<Appointment>,
  query: AppointmentListQuery,
  sort: Record<string, 1 | -1>,
  nowMinuteKey: string,
): Promise<{ rows: Array<WithId<Appointment>>; total: number }> => {
  const match: Record<string, unknown> = { ...filter };
  if (query.status) match.effectiveStatus = query.status;

  const [facet] = await getAppointmentCollection(db)
    .aggregate<{
      total: { count: number }[];
      rows: Array<WithId<Appointment>>;
    }>([
      {
        $addFields: {
          effectiveStatus: computedAppointmentStatusExpression(nowMinuteKey),
        },
      },
      { $match: match },
      {
        $facet: {
          total: [{ $count: "count" }],
          rows: [
            { $sort: sort },
            { $skip: (query.page - 1) * query.limit },
            { $limit: query.limit },
            { $project: { effectiveStatus: 0 } },
          ],
        },
      },
    ])
    .toArray();

  return {
    rows: facet?.rows ?? [],
    total: facet?.total[0]?.count ?? 0,
  };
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
    const [view] = await buildAppointmentViews(
      db,
      [appointment],
      toDhakaMinuteKey(now),
    );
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
  const nowMinuteKey = toDhakaMinuteKey();
  const filter: Filter<Appointment> = { patientUserId };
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

  const { rows, total } = await listAppointmentsWithComputedStatus(
    db,
    filter,
    query,
    { createdAt: -1, _id: -1 },
    nowMinuteKey,
  );

  return {
    data: await buildPatientAppointmentViews(db, rows, nowMinuteKey),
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

  const [view] = await buildPatientAppointmentViews(
    db,
    [appointment],
    toDhakaMinuteKey(),
    { includePatient: true },
  );
  return view;
};

export const listDoctorAppointments = async (
  db: Db,
  authenticatedUserId: string | ObjectId,
  query: AppointmentListQuery,
): Promise<AppointmentListResult> => {
  const doctorId = await resolveOperatorDoctorId(db, authenticatedUserId);

  const nowMinuteKey = toDhakaMinuteKey();
  const filter: Filter<Appointment> = { doctorId };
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

  const { rows, total } = await listAppointmentsWithComputedStatus(
    db,
    filter,
    query,
    { date: 1, startTime: 1, _id: 1 },
    nowMinuteKey,
  );

  return {
    data: await buildAppointmentViews(db, rows, nowMinuteKey, {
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
  const nowMinuteKey = toDhakaMinuteKey();
  const filter: Filter<Appointment> = {};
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

  const { rows, total } = await listAppointmentsWithComputedStatus(
    db,
    filter,
    query,
    { createdAt: -1, _id: -1 },
    nowMinuteKey,
  );

  return {
    data: await buildAppointmentViews(db, rows, nowMinuteKey, {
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

  const nowMinuteKey = toDhakaMinuteKey();
  const effectiveStatus = resolveAppointmentStatus(appointment, nowMinuteKey);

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
    OPERATOR_STATUS_TRANSITIONS[effectiveStatus] ?? [];
  if (!allowedNextStatuses.includes(payload.status)) {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      `Cannot change appointment status from '${effectiveStatus}' to '${payload.status}'.`,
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

    const [view] = await buildAppointmentViews(db, [updated], nowMinuteKey, {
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

  const nowMinuteKey = toDhakaMinuteKey();
  if (resolveAppointmentStatus(appointment, nowMinuteKey) !== "pending") {
    throw new AppointmentServiceError(
      409,
      "CONFLICT",
      "Only pending appointments can be cancelled.",
    );
  }

  const cancelled = await collection.findOneAndUpdate(
    {
      _id: appointmentId,
      patientUserId,
      status: "pending",
      $expr: {
        $or: [
          { $ne: [{ $type: "$date" }, "string"] },
          { $ne: [{ $type: "$startTime" }, "string"] },
          { $gt: [{ $concat: ["$date", " ", "$startTime"] }, nowMinuteKey] },
        ],
      },
    },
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

  const [view] = await buildPatientAppointmentViews(
    db,
    [cancelled],
    nowMinuteKey,
  );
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
  const nowMinuteKey = toDhakaMinuteKey();
  const effectiveStatus = resolveAppointmentStatus(appointment, nowMinuteKey);
  if (effectiveStatus === "cancelled" || effectiveStatus === "completed") {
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
      $expr: {
        $or: [
          { $ne: [{ $type: "$date" }, "string"] },
          { $ne: [{ $type: "$startTime" }, "string"] },
          { $gt: [{ $concat: ["$date", " ", "$startTime"] }, nowMinuteKey] },
        ],
      },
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

  const [view] = await buildPatientAppointmentViews(db, [paid], nowMinuteKey);
  return view;
};
