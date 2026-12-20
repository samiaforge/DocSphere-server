import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";

import {
  AuthConfigurationError,
  getBetterAuthJwtConfig,
} from "../config/auth.js";
import {
  isUserRole,
  type UserRole,
} from "../types/auth.js";

type RemoteJwks = ReturnType<typeof createRemoteJWKSet>;

const jwksByUrl = new Map<string, RemoteJwks>();

const getJwks = (jwksUrl: URL): RemoteJwks => {
  const key = jwksUrl.toString();
  const cached = jwksByUrl.get(key);
  if (cached) return cached;

  // jose caches the fetched key set and refetches automatically when it sees
  // an unknown `kid`, so Better Auth key rotation works without a restart.
  const jwks = createRemoteJWKSet(jwksUrl, {
    cacheMaxAge: 10 * 60 * 1000,
    cooldownDuration: 30 * 1000,
  });
  jwksByUrl.set(key, jwks);
  return jwks;
};

const sendAuthError = (
  res: Response,
  statusCode: 401 | 403,
  message: string,
): void => {
  if (statusCode === 401) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="docsphere"');
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
};

/**
 * Reads only the Authorization header. User id and role supplied in a request
 * body or query string are deliberately ignored.
 */
const getBearerToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;

  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
};

const ROLE_PRIORITY: Record<UserRole, number> = {
  user: 0,
  operator: 1,
  admin: 2,
};

/**
 * Better Auth's admin plugin stores roles as a comma-separated string (and
 * accepts arrays through its API). Resolve the highest supported role from the
 * signed claim instead of trusting arbitrary role values.
 */
const extractRole = (value: unknown): UserRole | null => {
  const candidates: string[] = [];

  if (typeof value === "string") {
    candidates.push(...value.split(","));
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string") candidates.push(...item.split(","));
    }
  }

  let highest: UserRole | null = null;
  for (const candidate of candidates) {
    const normalized = candidate.trim().toLowerCase();
    if (!isUserRole(normalized)) continue;

    if (!highest || ROLE_PRIORITY[normalized] > ROLE_PRIORITY[highest]) {
      highest = normalized;
    }
  }

  return highest;
};

/**
 * Verifies a Better Auth-issued Bearer JWT and attaches its verified identity
 * to `req.user`. Any missing, malformed, expired, or untrusted token receives
 * a 401 response and never reaches the route handler.
 */
export const authenticate: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const token = getBearerToken(req);
  if (!token) {
    sendAuthError(res, 401, "Authentication required.");
    return;
  }

  let config;
  try {
    config = getBetterAuthJwtConfig();
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      console.error("Authentication is misconfigured:", error.message);
      res.status(500).json({
        success: false,
        message: "Authentication service is unavailable.",
      });
      return;
    }
    throw error;
  }

  try {
    const { payload } = await jwtVerify(token, getJwks(config.jwksUrl), {
      issuer: config.issuer,
      audience: config.audience,
      clockTolerance: 5,
    });

    const userId =
      typeof payload.sub === "string" ? payload.sub.trim() : "";
    const role = extractRole(payload.role);

    // Better Auth always sets `sub` to the user id, and the admin plugin always
    // adds `role`. A token missing either claim is not a usable identity.
    if (!userId || !role) {
      sendAuthError(res, 401, "Invalid or expired authentication token.");
      return;
    }

    req.user = { id: userId, role };
    next();
  } catch {
    sendAuthError(res, 401, "Invalid or expired authentication token.");
  }
};

type RoleSelector = UserRole | readonly UserRole[];

/**
 * Authorizes an authenticated request against an explicit allow-list.
 * Must run after `authenticate`; a missing `req.user` is treated as 401.
 */
export const authorizeRoles = (...selection: RoleSelector[]): RequestHandler => {
  const allowedRoles = new Set<UserRole>(
    selection
      .flatMap((entry) => (typeof entry === "string" ? [entry] : [...entry]))
      .filter(isUserRole),
  );

  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      sendAuthError(res, 401, "Authentication required.");
      return;
    }

    if (!allowedRoles.has(user.role)) {
      sendAuthError(res, 403, "Forbidden: insufficient permissions.");
      return;
    }

    next();
  };
};
