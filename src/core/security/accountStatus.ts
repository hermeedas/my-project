// ─── ACCOUNT STATUS GUARDS ────────────────────────────────────────────────
// Single source of truth for whether a user may authenticate or keep a session.
// Deleted, inactive and suspended accounts are treated as unusable everywhere
// (OTP, session validation, requireCallerUser).

export const STAFF_ROLES = [
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export interface AccountFlags {
  isActive: boolean;
  deletedAt?: Date | null;
  suspendedAt?: Date | null;
}

export type AccountBlockReason = "deleted" | "suspended" | "inactive";

export function isStaffRole(role: string): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

export function getAccountBlockReason(user: AccountFlags): AccountBlockReason | null {
  if (user.deletedAt) return "deleted";
  if (user.suspendedAt) return "suspended";
  if (!user.isActive) return "inactive";
  return null;
}

export function isAccountUsable(user: AccountFlags): boolean {
  return getAccountBlockReason(user) === null;
}

/** Generic message — never reveals *why* the account cannot sign in. */
export const ACCOUNT_UNUSABLE_MESSAGE = "کد تایید نامعتبر یا منقضی شده است";
