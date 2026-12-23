import type { ObjectId } from "mongodb";

/**
 * Patient review of a completed consultation.
 *
 * Every reference field is copied from the appointment document on the
 * server (`doctorId`, `patientUserId`, `appointmentId`); the client only
 * supplies the appointment id, the rating and the review text.
 */
export interface Review {
  _id?: ObjectId;
  /** Appointment being reviewed. Unique per document (one review each). */
  appointmentId: ObjectId;
  /** Specialist reviewed, taken from the appointment (never the client). */
  doctorId: ObjectId;
  /** Patient who booked the appointment, taken from the verified JWT. */
  patientUserId: ObjectId;
  /** Whole-number rating from 1 to 5. */
  rating: number;
  /** Review text supplied by the patient. */
  comment: string;
  /** Public visibility flag. New reviews are published immediately. */
  isApproved: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Aggregated public rating figures for one specialist. */
export interface DoctorRatingSummary {
  /** Mean rating rounded to one decimal, or null when there are no reviews. */
  averageRating: number | null;
  totalReviews: number;
}

/**
 * Public review shape returned by the specialist reviews and featured
 * endpoints. The patient's Better Auth user id is never exposed.
 */
export interface ReviewPublicView {
  _id: ObjectId;
  rating: number;
  comment: string;
  patientName: string | null;
  createdAt: Date;
}

/** Public display data of the specialist a featured review belongs to. */
export interface ReviewDoctorSummary {
  _id: ObjectId;
  name: string | null;
  specialtyTitle: string;
  department: string;
  profileImagePath: string | null;
}

/** Home-page review enriched with the reviewed specialist's display data. */
export interface FeaturedReviewView extends ReviewPublicView {
  doctor: ReviewDoctorSummary | null;
}

/** Pagination metadata shared by review listings. */
export interface ReviewListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface ReviewListResult {
  data: ReviewPublicView[];
  meta: ReviewListMeta;
}
