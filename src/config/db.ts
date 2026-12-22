import dns from "node:dns";
import { MongoClient } from "mongodb";
import "dotenv/config";

import { logError, logEvent } from "../utils/logger.js";

const DEFAULT_DATABASE_NAME = "docspheredb";
const DEFAULT_SRV_HOST = "cluster0.w23gcv8.mongodb.net";
const DEFAULT_DNS_FALLBACK = ["8.8.8.8", "8.8.4.4"];

// Vercel functions are short-lived: fail before the platform kills the request
// so the API can answer 503 with a logged cause instead of a bare timeout.
const SERVER_SELECTION_TIMEOUT_MS = 8000;

/**
 * Database name used by every collection accessor. `MONGODB_DB_NAME` allows a
 * deployment to point at another database without code changes.
 */
export const getDatabaseName = (): string =>
  process.env.MONGODB_DB_NAME?.trim() || DEFAULT_DATABASE_NAME;

const firstNonEmpty = (...values: Array<string | undefined>): string | null => {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
};

function getMongoUri(): string {
  const explicitUri = process.env.MONGODB_URI?.trim();
  if (explicitUri) {
    return explicitUri;
  }

  const user = process.env.DB_USER?.trim();
  // Existing deployments use both spellings; accept either.
  const pass = firstNonEmpty(process.env.DB_PASS, process.env.DB_PASSWORD);
  if (user && pass) {
    const host = process.env.MONGODB_HOST?.trim() || DEFAULT_SRV_HOST;
    return `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}/`;
  }

  throw new Error(
    "MongoDB connection string is not configured. Set MONGODB_URI (or DB_USER plus DB_PASS/DB_PASSWORD).",
  );
}

const srvHostFromUri = (uri: string): string | null => {
  const match = /^mongodb\+srv:\/\/(?:[^@/]+@)?([^/?]+)/i.exec(uri);
  return match?.[1] ?? null;
};

/**
 * Some local networks cannot resolve Atlas SRV records with the system
 * resolver (the reason the previous code forced Google DNS globally). Forcing
 * public DNS is risky in serverless platforms, so only switch resolvers when
 * the platform resolver actually fails. Override with `MONGODB_DNS_SERVERS`.
 */
const ensureDnsCanResolveSrv = async (uri: string): Promise<void> => {
  const host = srvHostFromUri(uri);
  if (!host) return;

  try {
    await dns.promises.resolveSrv(`_mongodb._tcp.${host}`);
    return;
  } catch (error) {
    const configured = process.env.MONGODB_DNS_SERVERS?.split(",")
      .map((server) => server.trim())
      .filter(Boolean);
    const servers =
      configured && configured.length > 0 ? configured : DEFAULT_DNS_FALLBACK;

    dns.setServers(servers);
    logEvent("warn", "database.dns.fallback", {
      reason: (error as NodeJS.ErrnoException).code ?? "unknown",
      servers,
    });
  }
};

let client: MongoClient | null = null;
let connectionPromise: Promise<MongoClient> | null = null;

const getClient = async (): Promise<MongoClient> => {
  if (client) return client;

  const uri = getMongoUri();
  await ensureDnsCanResolveSrv(uri);

  client = new MongoClient(uri, {
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
  });

  return client;
};

export async function connectToMongoDB(): Promise<MongoClient> {
  if (!connectionPromise) {
    const startedAt = Date.now();

    connectionPromise = (async () => {
      const mongoClient = await getClient();
      await mongoClient.connect();
      logEvent("info", "database.connection.ready", {
        durationMs: Date.now() - startedAt,
      });
      return mongoClient;
    })().catch(async (error: unknown) => {
      connectionPromise = null;

      // A client that failed to connect must not be reused by later requests.
      const failedClient = client;
      client = null;
      if (failedClient) {
        await failedClient.close().catch(() => undefined);
      }

      logError("database.connection.failed", error, {
        durationMs: Date.now() - startedAt,
      });
      throw error;
    });
  }

  return connectionPromise;
}

export async function disconnectFromMongoDB(): Promise<void> {
  connectionPromise = null;
  const currentClient = client;
  client = null;
  if (currentClient) {
    await currentClient.close();
  }
}
