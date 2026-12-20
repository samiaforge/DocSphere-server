import type { Collection, Db, ObjectId } from "mongodb";

/**
 * Better Auth owns authentication data in the `user` collection. The admin
 * module only reads display fields from it when reviewing doctor applications.
 */
export const BETTER_AUTH_USER_COLLECTION = "user" as const;

export interface BetterAuthUserRecord {
  _id: ObjectId;
  name?: unknown;
  email?: unknown;
  image?: unknown;
  emailVerified?: unknown;
  role?: unknown;
  banned?: unknown;
}

export const getBetterAuthUserCollection = (
  db: Db,
): Collection<BetterAuthUserRecord> => {
  return db.collection<BetterAuthUserRecord>(BETTER_AUTH_USER_COLLECTION);
};
