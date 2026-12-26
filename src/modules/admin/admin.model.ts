import type { Collection, Db, ObjectId } from "mongodb";

/**
 * Better Auth owns authentication data in the `user` collection. The admin
 * module only reads display fields from it when reviewing doctor applications.
 */
export const BETTER_AUTH_USER_COLLECTION = "user" as const;

export interface BetterAuthUserRecord {
  /**
   * The MongoDB adapter stores ids as ObjectIds, but user documents created by
   * older adapters or imported data can keep the 24-char hex string form.
   */
  _id: ObjectId | string;
  name?: unknown;
  email?: unknown;
  image?: unknown;
  emailVerified?: unknown;
  role?: unknown;
  banned?: unknown;
  banReason?: unknown;
  banExpires?: unknown;
  phone?: unknown;
  phoneNumber?: unknown;
  bio?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const getBetterAuthUserCollection = (
  db: Db,
): Collection<BetterAuthUserRecord> => {
  return db.collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION);
};
