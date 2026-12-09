// ─── ENVIRONMENT-DEFINED SUPER ADMIN (PURE) ────────────────────────────────
// Reads and validates the break-glass credential from the deployment
// environment. Kept free of any database import so it can be unit-tested and
// reused by diagnostics without a DATABASE_URL.

import { checkUsername, normalizeUsername } from "@/core/auth/staff-credentials";
import { isPasswordVerifier, SCRYPT_PARAMS } from "@/core/security/password";

export const SUPER_ADMIN_ENV_KEYS = {
  username: "SUPER_ADMIN_USERNAME",
  password: "SUPER_ADMIN_PASSWORD",
  passwordHash: "SUPER_ADMIN_PASSWORD_HASH",
  phone: "SUPER_ADMIN_PHONE",
  firstName: "SUPER_ADMIN_FIRST_NAME",
  lastName: "SUPER_ADMIN_LAST_NAME",
} as const;

export interface SuperAdminEnvConfig {
  configured: boolean;
  username: string;
  /** "hash" when the verifier came from env, "password" when hashed here. */
  credentialSource: "hash" | "password" | "none";
  phone: string | null;
  firstName: string;
  lastName: string;
  /** Human-readable reason when `configured` is false. */
  problem?: string;
}

function envValue(key: string): string {
  const raw = process.env[key];
  return typeof raw === "string" ? raw.trim() : "";
}

/** Read + validate the environment without touching the database. */
export function readSuperAdminEnv(): SuperAdminEnvConfig {
  const rawUsername = envValue(SUPER_ADMIN_ENV_KEYS.username);
  const passwordHash = process.env[SUPER_ADMIN_ENV_KEYS.passwordHash];
  const password = process.env[SUPER_ADMIN_ENV_KEYS.password];

  const base = {
    username: normalizeUsername(rawUsername),
    phone: envValue(SUPER_ADMIN_ENV_KEYS.phone) || null,
    firstName: envValue(SUPER_ADMIN_ENV_KEYS.firstName) || "مدیر ارشد",
    lastName: envValue(SUPER_ADMIN_ENV_KEYS.lastName) || "سامانه",
  };

  if (!rawUsername) {
    return { ...base, configured: false, credentialSource: "none", problem: "SUPER_ADMIN_USERNAME is not set" };
  }

  const usernameCheck = checkUsername(rawUsername);
  if (!usernameCheck.ok) {
    return {
      ...base,
      configured: false,
      credentialSource: "none",
      problem: `SUPER_ADMIN_USERNAME is invalid: ${usernameCheck.error ?? "unknown"}`,
    };
  }

  if (typeof passwordHash === "string" && passwordHash.trim().length > 0) {
    if (!isPasswordVerifier(passwordHash.trim())) {
      return {
        ...base,
        configured: false,
        credentialSource: "none",
        problem: `SUPER_ADMIN_PASSWORD_HASH is not a scrypt verifier (expected scrypt$1$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$salt$key)`,
      };
    }
    return { ...base, configured: true, credentialSource: "hash" };
  }

  if (typeof password === "string" && password.length >= 12) {
    return { ...base, configured: true, credentialSource: "password" };
  }

  return {
    ...base,
    configured: false,
    credentialSource: "none",
    problem:
      "neither SUPER_ADMIN_PASSWORD_HASH (preferred) nor a SUPER_ADMIN_PASSWORD of at least 12 characters is set",
  };
}

/** True when the env pair is present and usable (no database access). */
export function superAdminConfigured(): boolean {
  return readSuperAdminEnv().configured;
}
