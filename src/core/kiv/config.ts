import { validateKivDatabaseEnvironment } from "@/core/kiv/database";

/** KIV intake is opt-in and requires a dedicated private-network database, not the app DB. */
export type KivConfigEnvironment = Readonly<Record<string, string | undefined>>;

function hasPrivateKivDatabase(env: KivConfigEnvironment): boolean {
  try {
    validateKivDatabaseEnvironment(env);
    return true;
  } catch {
    return false;
  }
}

function isPolicyVersion(value: string | undefined): boolean {
  return /^[A-Za-z0-9._-]{1,40}$/.test(value?.trim() || "");
}

export function isKivCaseManagementEnabled(env: KivConfigEnvironment = process.env): boolean {
  return hasPrivateKivDatabase(env) &&
    env.KIV_CASES_ENABLED === "true" &&
    isPolicyVersion(env.KIV_POLICY_VERSION) &&
    isPolicyVersion(env.KIV_CONSENT_VERSION);
}

export function getKivPolicyVersion(env: KivConfigEnvironment = process.env): string | null {
  const value = env.KIV_POLICY_VERSION?.trim();
  return value || null;
}

export function getKivConsentVersion(env: KivConfigEnvironment = process.env): string | null {
  const value = env.KIV_CONSENT_VERSION?.trim();
  return value || null;
}

export interface KivRetentionPolicy {
  version: string;
  days: number;
}

export function getKivRetentionPolicy(env: KivConfigEnvironment = process.env): KivRetentionPolicy | null {
  const version = env.KIV_RETENTION_POLICY_VERSION?.trim();
  const rawDays = env.KIV_ARTIFACT_RETENTION_DAYS?.trim() || "";
  const days = /^\d{1,3}$/.test(rawDays) ? Number(rawDays) : NaN;
  if (!isPolicyVersion(version) || !Number.isInteger(days) || days < 1 || days > 365) return null;
  return { version: version!, days };
}

export function isKivCaptureEnabled(env: KivConfigEnvironment = process.env): boolean {
  return isKivCaseManagementEnabled(env) &&
    env.KIV_CAPTURE_ENABLED === "true" &&
    getKivRetentionPolicy(env) !== null;
}
