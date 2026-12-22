type LogLevel = "info" | "warn" | "error";

type LogFields = Record<string, unknown>;

const REDACTED = "[redacted]";

/**
 * Removes credentials from strings before they reach the logs. MongoDB errors
 * and stack traces can embed connection details, so URI userinfo and common
 * secret assignments are redacted defensively.
 */
export const redactSecrets = (value: string): string =>
  value
    .replace(/\b(mongodb(?:\+srv)?:\/\/)[^\s@/]+@/gi, `$1${REDACTED}@`)
    .replace(
      /\b(password|passwd|pwd|secret|token|api[_-]?key|authorization)\b(\s*[:=]\s*)(["']?)[^\s"',;}]+\3/gi,
      (_match, key: string, separator: string, quote: string) =>
        `${key}${separator}${quote}${REDACTED}${quote}`,
    );

const serializeError = (error: unknown): LogFields => {
  if (error instanceof Error) {
    const withCode = error as Error & { code?: unknown };
    return {
      name: error.name,
      message: redactSecrets(error.message),
      ...(withCode.code !== undefined ? { code: withCode.code } : {}),
      ...(error.stack ? { stack: redactSecrets(error.stack) } : {}),
    };
  }

  return { message: redactSecrets(String(error)) };
};

/**
 * Emits one JSON line per event so Vercel/host logs stay easy to filter.
 * Never pass secrets or credentials in `fields`.
 */
export const logEvent = (
  level: LogLevel,
  event: string,
  fields: LogFields = {},
): void => {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...fields,
  });

  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
};

export const logError = (
  event: string,
  error: unknown,
  fields: LogFields = {},
): void => {
  logEvent("error", event, { ...fields, error: serializeError(error) });
};
