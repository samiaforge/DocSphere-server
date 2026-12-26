import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const getBearerToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;

  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
};

/**
 * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is
 * set on the project. Fail closed when the secret is missing so the cron route
 * can never be invoked anonymously.
 */
export const requireCronSecret = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    res.status(503).json({
      success: false,
      message: "Cron secret is not configured.",
    });
    return;
  }

  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      message: "Cron authentication required.",
    });
    return;
  }

  const expected = Buffer.from(secret, "utf8");
  const provided = Buffer.from(token, "utf8");

  if (
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  ) {
    res.status(401).json({
      success: false,
      message: "Invalid cron authentication token.",
    });
    return;
  }

  next();
};
