import "dotenv/config";

/**
 * Better Auth is configured in the Next.js client (`docsphere-client/web/lib/auth.ts`).
 *
 * That configuration uses the JWT plugin with its defaults:
 * - tokens are signed with an asymmetric key managed by the plugin (JWKS), not a shared secret;
 * - `issuer` and `audience` default to the Better Auth base URL origin;
 * - the public keys are exposed at `<baseURL><basePath>/jwks` (default basePath `/api/auth`).
 *
 * The Express server therefore verifies tokens against Better Auth's public JWKS.
 * It never needs `BETTER_AUTH_SECRET`, which must stay on the auth server only.
 */
const DEFAULT_BETTER_AUTH_BASE_PATH = "/api/auth";

export type BetterAuthJwtConfig = {
  issuer: string;
  audience: string;
  jwksUrl: URL;
};

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

const normalizeBasePath = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return DEFAULT_BETTER_AUTH_BASE_PATH;

  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
};

const parseHttpUrl = (value: string, label: string): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AuthConfigurationError(`${label} must be a valid absolute URL.`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AuthConfigurationError(`${label} must use http or https.`);
  }

  return url;
};

/**
 * Reads the same Better Auth base URL that the Next.js auth server uses.
 * Optional overrides exist for deployments that put the auth server behind a
 * different public origin, but the defaults mirror the current client config.
 */
export const getBetterAuthJwtConfig = (): BetterAuthJwtConfig => {
  const configuredBaseUrl = process.env.BETTER_AUTH_URL?.trim();
  if (!configuredBaseUrl) {
    throw new AuthConfigurationError(
      "BETTER_AUTH_URL is required to verify Better Auth JWTs.",
    );
  }

  const baseUrl = parseHttpUrl(configuredBaseUrl, "BETTER_AUTH_URL");
  const issuer =
    process.env.BETTER_AUTH_JWT_ISSUER?.trim() || baseUrl.origin;
  const audience =
    process.env.BETTER_AUTH_JWT_AUDIENCE?.trim() || issuer;

  const configuredJwksUrl = process.env.BETTER_AUTH_JWKS_URL?.trim();
  const jwksUrl = configuredJwksUrl
    ? parseHttpUrl(configuredJwksUrl, "BETTER_AUTH_JWKS_URL")
    : new URL(
        `${baseUrl.origin}${normalizeBasePath(
          process.env.BETTER_AUTH_BASE_PATH ?? DEFAULT_BETTER_AUTH_BASE_PATH,
        )}/jwks`,
      );

  return { issuer, audience, jwksUrl };
};
