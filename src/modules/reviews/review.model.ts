import type { Collection, Db, IndexDescription } from "mongodb";
import type { Review } from "./review.interface.ts";

export const REVIEW_COLLECTION = "reviews" as const;

export type ReviewDocument = Review;

export const reviewIndexes: IndexDescription[] = [
  {
    // One review per appointment. Also the database-level backstop against
    // duplicate submissions racing past the service-level check.
    key: { appointmentId: 1 },
    unique: true,
    name: "uniq_reviews_appointmentId",
  },
  {
    // Specialist details: approved reviews newest first, and the average
    // rating aggregation filtered by doctor.
    key: { doctorId: 1, isApproved: 1, createdAt: -1 },
    name: "idx_reviews_doctor_approved_createdAt",
  },
  {
    // Home page featured reviews: approved reviews, highest rated first.
    key: { isApproved: 1, rating: -1, createdAt: -1 },
    name: "idx_reviews_approved_rating_createdAt",
  },
  {
    // A patient's own review history.
    key: { patientUserId: 1, createdAt: -1 },
    name: "idx_reviews_patient_createdAt",
  },
];

export const getReviewCollection = (db: Db): Collection<ReviewDocument> => {
  return db.collection<ReviewDocument>(REVIEW_COLLECTION);
};

export const ensureReviewIndexes = async (db: Db): Promise<void> => {
  await getReviewCollection(db).createIndexes(reviewIndexes);
};
