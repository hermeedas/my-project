// ─── KARIXO RBAC PERMISSION MATRIX ────────────────────────────────────────
// Centralized role-based access control for all protected marketplace actions.

export type Role =
  | "guest"
  | "client"
  | "specialist"
  | "moderator"
  | "support_agent"
  | "financial_manager"
  | "admin"
  | "super_admin";

export type Permission =
  | "auth.login"
  | "profile.read"
  | "profile.update"
  | "request.create"
  | "request.read_own"
  | "request.read_all"
  | "request.update_own"
  | "request.cancel_own"
  | "request.transition"
  | "offer.create"
  | "offer.accept"
  | "offer.reject"
  | "chat.read"
  | "chat.send"
  | "payment.create"
  | "payment.verify"
  | "payment.refund_request"
  | "settlement.request"
  | "settlement.manage"
  | "review.create"
  | "review.moderate"
  | "dispute.create"
  | "dispute.manage"
  | "ticket.create"
  | "ticket.manage"
  | "verification.upload"
  | "verification.review"
  | "admin.dashboard"
  | "admin.users.manage"
  | "admin.specialists.manage"
  | "admin.services.manage"
  | "admin.finance.manage"
  | "admin.settings.manage"
  | "admin.audit.read"
  | "reports.manage"
  | "feature_flags.manage";

// Exported so the P9 sync script (`scripts/sync-rbac.mjs`) and the drift test
// (`src/tests/rbac-drift.test.ts`) can treat this matrix as the single source
// of truth for the DB mirror. Enforcement helpers below are unchanged.
export const rolePermissions: Record<Role, Permission[]> = {
  guest: ["auth.login"],
  client: [
    "auth.login",
    "profile.read",
    "profile.update",
    "request.create",
    "request.read_own",
    "request.update_own",
    "request.cancel_own",
    "offer.accept",
    "offer.reject",
    "chat.read",
    "chat.send",
    "payment.create",
    "payment.verify",
    "payment.refund_request",
    "review.create",
    "dispute.create",
    "ticket.create",
  ],
  specialist: [
    "auth.login",
    "profile.read",
    "profile.update",
    "request.read_all",
    "request.transition",
    "offer.create",
    "chat.read",
    "chat.send",
    "settlement.request",
    "verification.upload",
    "ticket.create",
    "dispute.create",
  ],
  moderator: [
    "auth.login",
    "profile.read",
    "request.read_all",
    "review.moderate",
    "reports.manage",
    "ticket.manage",
    "admin.dashboard",
  ],
  support_agent: [
    "auth.login",
    "profile.read",
    "request.read_all",
    "chat.read",
    "ticket.manage",
    "dispute.manage",
    "admin.dashboard",
  ],
  financial_manager: [
    "auth.login",
    "profile.read",
    "request.read_all",
    "settlement.manage",
    "payment.refund_request",
    "admin.dashboard",
    "admin.finance.manage",
    "admin.audit.read",
  ],
  admin: [
    "auth.login",
    "profile.read",
    "profile.update",
    "request.read_all",
    "request.transition",
    "offer.accept",
    "chat.read",
    "chat.send",
    "payment.create",
    "payment.verify",
    "payment.refund_request",
    "settlement.manage",
    "review.moderate",
    "reports.manage",
    "dispute.manage",
    "ticket.manage",
    "verification.review",
    "admin.dashboard",
    "admin.users.manage",
    "admin.specialists.manage",
    "admin.services.manage",
    "admin.finance.manage",
    "admin.settings.manage",
    "admin.audit.read",
    "feature_flags.manage",
  ],
  super_admin: [
    "auth.login",
    "profile.read",
    "profile.update",
    "request.create",
    "request.read_own",
    "request.read_all",
    "request.update_own",
    "request.cancel_own",
    "request.transition",
    "offer.create",
    "offer.accept",
    "offer.reject",
    "chat.read",
    "chat.send",
    "payment.create",
    "payment.verify",
    "payment.refund_request",
    "settlement.request",
    "settlement.manage",
    "review.create",
    "review.moderate",
    "reports.manage",
    "dispute.create",
    "dispute.manage",
    "ticket.create",
    "ticket.manage",
    "verification.upload",
    "verification.review",
    "admin.dashboard",
    "admin.users.manage",
    "admin.specialists.manage",
    "admin.services.manage",
    "admin.finance.manage",
    "admin.settings.manage",
    "admin.audit.read",
    "feature_flags.manage",
  ],
};

export interface PermissionCheck {
  allowed: boolean;
  reason?: string;
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return rolePermissions[role]?.includes(permission) ?? false;
}

export function requirePermission(role: Role, permission: Permission): PermissionCheck {
  if (hasPermission(role, permission)) return { allowed: true };
  return {
    allowed: false,
    reason: "شما دسترسی لازم برای انجام این عملیات را ندارید",
  };
}

export function getPermissions(role: Role): Permission[] {
  return [...(rolePermissions[role] || [])];
}

export function canAccessAdmin(role: Role): boolean {
  return ["moderator", "support_agent", "financial_manager", "admin", "super_admin"].includes(role);
}
