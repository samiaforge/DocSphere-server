export const USER_ROLES = ["user", "operator", "admin"];
export const isUserRole = (value) => typeof value === "string" &&
    USER_ROLES.some((role) => role === value);
