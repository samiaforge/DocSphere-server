/**
 * Operator analytics API types.
 *
 * The endpoint is scoped to the authenticated operator's own doctor profile,
 * so every figure below belongs to one doctor.
 */

/** Appointment counts grouped by the persisted appointment status. */
export interface OperatorConsultationProgress {
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
}

/** Top-level figures rendered by the operator analytics dashboard. */
export interface OperatorAnalyticsSummary {
  doctorId: string;
  /** Sum of successfully paid payments, converted from minor units to BDT. */
  totalRevenueBDT: number;
  totalAppointments: number;
  completedConsultations: number;
  consultationProgress: OperatorConsultationProgress;
  /**
   * Average patient rating for this doctor.
   *
   * DocSphere has no patient review collection yet, so there are no review
   * records to average. The value is `null` (never mocked) and will become a
   * number once real review records exist.
   */
  averageRating: number | null;
  /** Number of patient review records included in `averageRating`. */
  ratingCount: number;
}

/** Appointment count for one calendar month (`YYYY-MM`). */
export interface MonthlyAppointmentVolumePoint {
  month: string;
  appointments: number;
}

/** Paid revenue for one calendar month (`YYYY-MM`). */
export interface MonthlyRevenuePoint {
  month: string;
  revenueBDT: number;
}

/** Full `GET /api/analytics/operator` response payload. */
export interface OperatorAnalytics {
  summary: OperatorAnalyticsSummary;
  monthlyAppointmentVolume: MonthlyAppointmentVolumePoint[];
  /** Exactly 12 entries, oldest to newest, zero-filled when a month has no revenue. */
  monthlyRevenue: MonthlyRevenuePoint[];
}
