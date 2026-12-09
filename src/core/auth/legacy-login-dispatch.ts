export type LegacyLoginTarget = "staff-password" | "otp-request" | "otp-verify";

/**
 * Map the removed generic login URL onto the current separated authentication
 * endpoints. Mixed public/staff payloads are rejected rather than guessed.
 */
export function resolveLegacyLoginTarget(value: unknown): LegacyLoginTarget | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const hasStaffField = has("username") || has("password");
  const hasPublicField = has("phone") || has("code");
  if (hasStaffField && hasPublicField) return null;
  if (hasStaffField) return "staff-password";
  if (has("code")) return "otp-verify";
  if (has("phone")) return "otp-request";
  return null;
}
