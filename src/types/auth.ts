export const USER_ROLES = ["user", "operator", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export type AuthenticatedUser = {
  /** Better Auth user id, taken from the verified JWT `sub` claim. */
  id: string;
  /** Role from the verified JWT `role` claim. */
  role: UserRole;
};

export const isUserRole = (value: unknown): value is UserRole =>
  typeof value === "string" &&
  USER_ROLES.some((role) => role === value);

/**
 * Express request identity set by the `authenticate` middleware after the
 * Bearer JWT has been verified. Declared in this module (which the middleware
 * and controllers already import) rather than in an ambient `.d.ts`, so the
 * augmentation is always part of the compilation, regardless of how
 * `include` resolves declaration files.
 */
declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
