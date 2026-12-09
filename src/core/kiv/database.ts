import { Pool, type PoolClient } from "pg";
import { isIP } from "node:net";

export type KivDatabaseEnvironment = Readonly<Record<string, string | undefined>>;

export type KivDatabaseConfigErrorCode =
  | "KIV_DATABASE_NOT_CONFIGURED"
  | "KIV_DATABASE_NOT_PRIVATE"
  | "KIV_DATABASE_NOT_SEPARATE"
  | "KIV_DATABASE_TLS_REQUIRED"
  | "KIV_DATABASE_URL_INVALID"
  | "KIV_RATE_LIMIT_SECRET_REQUIRED"
  | "KIV_APP_NOT_SELF_HOSTED";

export class KivDatabaseConfigError extends Error {
  constructor(readonly code: KivDatabaseConfigErrorCode, message: string) {
    super(message);
    this.name = "KivDatabaseConfigError";
  }
}

function isPrivateIpv4(host: string): boolean {
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return octets[0] === 10 ||
    octets[0] === 127 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

function isPrivateIpv6(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd");
}

function isApprovedPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const ipVersion = isIP(host);
  if (ipVersion === 4) return isPrivateIpv4(host);
  if (ipVersion === 6) return isPrivateIpv6(host);
  return host === "localhost" ||
    host === "kiv-db" ||
    host === "postgres" ||
    host === "db" ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.endsWith(".svc.cluster.local");
}

function deploymentFlagIsActive(value: string | undefined): boolean {
  return Boolean(value && !["false", "0", "no"].includes(value.trim().toLowerCase()));
}

export function validateKivDatabaseEnvironment(env: KivDatabaseEnvironment = process.env): URL {
  if (
    env.KIV_APP_SELF_HOSTED !== "true" ||
    deploymentFlagIsActive(env.AWS_LAMBDA_FUNCTION_NAME) ||
    deploymentFlagIsActive(env.LAMBDA_TASK_ROOT) ||
    env.NEXT_RUNTIME?.toLowerCase() === "edge"
  ) {
    throw new KivDatabaseConfigError("KIV_APP_NOT_SELF_HOSTED", "KIV requires the self-hosted Node.js application runtime");
  }
  if (env.KIV_DATABASE_SELF_HOSTED !== "true" || !env.KIV_DATABASE_URL?.trim()) {
    throw new KivDatabaseConfigError("KIV_DATABASE_NOT_CONFIGURED", "KIV requires a separately configured self-hosted PostgreSQL database");
  }

  let url: URL;
  try {
    url = new URL(env.KIV_DATABASE_URL);
  } catch {
    throw new KivDatabaseConfigError("KIV_DATABASE_URL_INVALID", "KIV database URL is invalid");
  }
  if (!/^[a-fA-F0-9]{64}$/.test(env.KIV_RATE_LIMIT_HMAC_SECRET || "")) {
    throw new KivDatabaseConfigError("KIV_RATE_LIMIT_SECRET_REQUIRED", "KIV requires a dedicated 256-bit rate-limit HMAC secret");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password || !url.pathname || url.pathname === "/") {
    throw new KivDatabaseConfigError("KIV_DATABASE_URL_INVALID", "KIV database URL is incomplete");
  }
  if (!isApprovedPrivateHostname(url.hostname)) {
    throw new KivDatabaseConfigError("KIV_DATABASE_NOT_PRIVATE", "KIV database host must be loopback, private-network, or an approved internal DNS name");
  }
  if (env.DATABASE_URL?.trim()) {
    try {
      const appUrl = new URL(env.DATABASE_URL);
      const sameDatabase = decodeURIComponent(appUrl.pathname) === decodeURIComponent(url.pathname);
      // Require a distinct database name even when host aliases differ: the
      // same PostgreSQL instance can be reached as localhost/127.0.0.1 or via
      // multiple private DNS names, so endpoint-string equality is insufficient.
      if (sameDatabase) {
        throw new KivDatabaseConfigError("KIV_DATABASE_NOT_SEPARATE", "KIV database must be a different PostgreSQL database from the application database");
      }
    } catch (error) {
      if (error instanceof KivDatabaseConfigError) throw error;
      // The app database is validated by the application DB layer; do not leak its URL here.
    }
  }

  const sslMode = (url.searchParams.get("sslmode") || "").toLowerCase();
  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname.replace(/^\[|\]$/g, "").toLowerCase());
  const explicitlyLocalTlsOff = isLoopback && env.KIV_DATABASE_SSL === "disable";
  if (!explicitlyLocalTlsOff && !["verify-ca", "verify-full", "require"].includes(sslMode)) {
    throw new KivDatabaseConfigError("KIV_DATABASE_TLS_REQUIRED", "KIV database URL must explicitly require TLS (sslmode=verify-full recommended)");
  }
  return url;
}

let pool: Pool | null = null;
export function getKivPool(env: KivDatabaseEnvironment = process.env): Pool {
  if (pool) return pool;
  const url = validateKivDatabaseEnvironment(env);
  pool = new Pool({
    connectionString: url.toString(),
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    query_timeout: 20_000,
  });
  pool.on("error", (error) => {
    console.error("[kiv-db] private PostgreSQL pool error:", error instanceof Error ? error.name : "unknown");
  });
  return pool;
}

export async function closeKivPool(): Promise<void> {
  const current = pool;
  pool = null;
  if (current) await current.end();
}

export type KivDbClient = PoolClient;
