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
