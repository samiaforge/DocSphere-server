import type { Document } from "mongodb";
import type {
  Appointment,
  AppointmentPaymentStatus,
  AppointmentStatus,
} from "./appointment.interface.ts";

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
 * key. Appointment dates and times use the same zero-padded format, so string
 * comparison is chronological without hard-coding a UTC offset.
 */
export const toDhakaMinuteKey = (moment: Date = new Date()): string => {
  const parts = dhakaClockFormatter.formatToParts(moment);
  const valueOf = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return `${valueOf("year")}-${valueOf("month")}-${valueOf("day")} ${valueOf("hour")}:${valueOf("minute")}`;
};

/** Forward-only order of appointment statuses used to prevent status rollbacks. */
const APPOINTMENT_STATUS_ORDER: Record<AppointmentStatus, number> = {
  pending: 0,
  "in-progress": 1,
  completed: 2,
  cancelled: 3,
};

export type AppointmentClockFields = Pick<
  Appointment,
  "status" | "date" | "startTime" | "endTime"
> & { paymentStatus?: AppointmentPaymentStatus };

/**
 * Derives the status an appointment should display at read time without any
 * background database updates:
 * - Persisted `cancelled` and `completed` are terminal and never overwritten.
 * - Unpaid appointments appear `cancelled` once their start time is reached.
 * - Paid appointments appear `in-progress` from start time and `completed` at
 *   or after end time, preserving a doctor's manual `in-progress` transition.
 */
export const resolveAppointmentStatus = (
  appointment: AppointmentClockFields,
  nowMinuteKey: string = toDhakaMinuteKey(),
): AppointmentStatus => {
  const storedStatus = appointment.status;
  if (storedStatus === "cancelled" || storedStatus === "completed") {
    return storedStatus;
  }

  const { date, startTime, endTime } = appointment;
  if (
    typeof date !== "string" ||
    typeof startTime !== "string" ||
    typeof endTime !== "string"
  ) {
    return storedStatus;
  }

  const startKey = `${date} ${startTime}`;
  const endKey = `${date} ${endTime}`;

  if ((appointment.paymentStatus ?? "unpaid") !== "paid") {
    return nowMinuteKey >= startKey ? "cancelled" : storedStatus;
  }

  const timeStatus: AppointmentStatus =
    nowMinuteKey >= endKey
      ? "completed"
      : nowMinuteKey >= startKey
        ? "in-progress"
        : "pending";

  return APPOINTMENT_STATUS_ORDER[storedStatus] >
    APPOINTMENT_STATUS_ORDER[timeStatus]
    ? storedStatus
    : timeStatus;
};

/**
 * MongoDB aggregation equivalent of `resolveAppointmentStatus`. Used for
 * status filters, pagination totals and analytics so every API read agrees on
 * the derived status without writing it back to the database.
 */
export const computedAppointmentStatusExpression = (
  nowMinuteKey: string,
): Document => {
  const hasClock = {
    $and: [
      { $eq: [{ $type: "$date" }, "string"] },
      { $eq: [{ $type: "$startTime" }, "string"] },
      { $eq: [{ $type: "$endTime" }, "string"] },
    ],
  };
  const paymentStatus = { $ifNull: ["$paymentStatus", "unpaid"] };
  const startKey = { $concat: ["$date", " ", "$startTime"] };
  const endKey = { $concat: ["$date", " ", "$endTime"] };
  const timeStatus = {
    $switch: {
      branches: [
        { case: { $gte: [nowMinuteKey, endKey] }, then: "completed" },
        { case: { $gte: [nowMinuteKey, startKey] }, then: "in-progress" },
      ],
      default: "pending",
    },
  };

  return {
    $switch: {
      branches: [
        {
          case: { $in: ["$status", ["cancelled", "completed"]] },
          then: "$status",
        },
        {
          case: {
            $and: [
              hasClock,
              { $ne: [paymentStatus, "paid"] },
              { $gte: [nowMinuteKey, startKey] },
            ],
          },
          then: "cancelled",
        },
        {
          case: { $and: [hasClock, { $eq: [paymentStatus, "paid"] }] },
          then: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "in-progress"] },
                  { $eq: [timeStatus, "pending"] },
                ],
              },
              "in-progress",
              timeStatus,
            ],
          },
        },
      ],
      default: "$status",
    },
  };
};
