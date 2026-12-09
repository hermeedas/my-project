// ─── KARIXO ESCROW PAYMENT STATE MACHINE ──────────────────────────────────

import type { Role, Permission } from "@/core/auth/rbac";
import { requirePermission } from "@/core/auth/rbac";

export type EscrowStatus =
  | "created"
  | "payment_pending"
  | "paid"
  | "held_in_escrow"
  | "service_completed"
  | "release_requested"
  | "settled"
  | "refunded"
  | "disputed"
  | "cancelled";

export type EscrowAction =
  | "initiate_payment"
  | "mark_paid"
  | "hold_escrow"
  | "complete_service"
  | "request_release"
  | "settle"
  | "refund"
  | "dispute"
  | "cancel";

interface EscrowTransition {
  from: EscrowStatus[];
  to: EscrowStatus;
  permission: Permission;
  roles: Role[];
  message: string;
}

export const escrowTransitions: Record<EscrowAction, EscrowTransition> = {
  initiate_payment: {
    from: ["created"],
    to: "payment_pending",
    permission: "payment.create",
    roles: ["client", "admin", "super_admin"],
    message: "پرداخت آغاز شد",
  },
  mark_paid: {
    from: ["payment_pending"],
    to: "paid",
    permission: "payment.verify",
    roles: ["client", "financial_manager", "admin", "super_admin"],
    message: "پرداخت تایید شد",
  },
  hold_escrow: {
    from: ["paid"],
    to: "held_in_escrow",
    permission: "payment.verify",
    roles: ["financial_manager", "admin", "super_admin"],
    message: "پرداخت محافظت‌شده ثبت شد",
  },
  complete_service: {
    from: ["held_in_escrow"],
    to: "service_completed",
    permission: "request.transition",
    roles: ["specialist", "admin", "super_admin"],
    message: "خدمات توسط متخصص تکمیل شد",
  },
  request_release: {
    // held_in_escrow covers the KARIXO flow, where the escrow row stays in
    // held_in_escrow through service completion (the release request is the
    // moment the funds start moving).
    from: ["service_completed", "held_in_escrow"],
    to: "release_requested",
    permission: "settlement.request",
    roles: ["specialist", "financial_manager", "admin", "super_admin"],
    message: "درخواست تسویه ثبت شد",
  },
  settle: {
    from: ["release_requested", "service_completed"],
    to: "settled",
    permission: "settlement.manage",
    roles: ["financial_manager", "admin", "super_admin"],
    message: "وجه با موفقیت تسویه شد",
  },
  refund: {
    from: ["payment_pending", "paid", "held_in_escrow", "service_completed", "release_requested", "disputed"],
    to: "refunded",
    permission: "admin.finance.manage",
    roles: ["financial_manager", "admin", "super_admin"],
    message: "وجه به مشتری بازگشت داده شد",
  },
  dispute: {
    from: ["paid", "held_in_escrow", "service_completed", "release_requested"],
    to: "disputed",
    permission: "dispute.create",
    roles: ["client", "specialist", "support_agent", "admin", "super_admin"],
    message: "پرداخت وارد وضعیت اختلاف شد",
  },
  cancel: {
    from: ["created", "payment_pending"],
    to: "cancelled",
    permission: "payment.create",
    roles: ["client", "financial_manager", "admin", "super_admin"],
    message: "پرداخت لغو شد",
  },
};

export function transitionEscrow(
  current: EscrowStatus,
  action: EscrowAction,
  role: Role
): { allowed: boolean; nextStatus?: EscrowStatus; message: string } {
  const rule = escrowTransitions[action];
  if (!rule) return { allowed: false, message: "عملیات پرداخت تعریف نشده است" };
  if (!rule.from.includes(current)) return { allowed: false, message: "وضعیت پرداخت اجازه این عملیات را نمی‌دهد" };
  if (!rule.roles.includes(role)) return { allowed: false, message: "نقش شما اجازه این عملیات مالی را ندارد" };

  const permission = requirePermission(role, rule.permission);
  if (!permission.allowed) return { allowed: false, message: permission.reason || "دسترسی غیرمجاز" };

  return { allowed: true, nextStatus: rule.to, message: rule.message };
}

export function getEscrowStatusLabel(status: EscrowStatus): string {
  const labels: Record<EscrowStatus, string> = {
    created: "ایجاد شده",
    payment_pending: "در انتظار پرداخت",
    paid: "پرداخت شده",
    held_in_escrow: "پرداخت محافظت‌شده",
    service_completed: "خدمات تکمیل شد",
    release_requested: "درخواست تسویه",
    settled: "تسویه شده",
    refunded: "بازگشت وجه",
    disputed: "اختلاف مالی",
    cancelled: "لغو شده",
  };
  return labels[status];
}
