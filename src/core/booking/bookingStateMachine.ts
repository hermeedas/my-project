// ─── KARIXO BOOKING STATE MACHINE — PRODUCTION HARDENED ───────────────────
// Mirrors requestStateMachine and escrowStateMachine patterns.
// Secure Escrow Flow: Specialist cannot directly release payment.
// Every status transition must be logged via booking_events.

import { isServerOwnedBookingAction } from "./booking-payment-boundary";
import type { Role, Permission } from "@/core/auth/rbac";
import { requirePermission } from "@/core/auth/rbac";

export type BookingStatus =
  | "pending"
  | "confirmed"
  | "payment_pending"
  | "paid"
  | "in_progress"
  | "completed"
  | "waiting_confirmation" // NEW: specialist completed, waiting for customer confirmation (Customer Confirmation Window)
  | "customer_confirmed" // NEW: customer confirmed completion
  | "waiting_settlement" // NEW: waiting for settlement after confirmation
  | "settled" // NEW: payment released
  | "cancelled"
  | "rejected"
  | "expired"
  | "disputed"
  | "no_show";

export type BookingAction =
  | "request" // client creates booking → pending (or confirmed if direct)
  | "approve" // specialist approves pending → confirmed
  | "reject" // specialist rejects pending → rejected
  | "request_payment" // system/client → payment_pending
  | "confirm_payment" // payment gateway → paid (→ held_in_escrow via payment flow)
  | "check_in" // NEW: Proof of Service — specialist or client check-in | SERVICE_STARTED event
  | "start_service" // specialist → in_progress (requires check-in or payment)
  | "complete_service" // specialist → completed → waiting_confirmation (NOT directly settled)
  | "customer_confirm" // NEW: client confirms completion → customer_confirmed
  | "auto_release" // NEW: system auto-release after safety window → waiting_settlement
  | "request_settlement" // NEW: request settlement after confirmation
  | "settle" // NEW: financial_manager settles → settled
  | "confirm_completion" // legacy alias for customer_confirm (backwards compat)
  | "cancel_by_client"
  | "cancel_by_specialist"
  | "expire"
  | "open_dispute"
  | "mark_no_show";

interface TransitionRule {
  from: BookingStatus[];
  to: BookingStatus;
  permission: Permission;
  allowedRoles: Role[];
  message: string;
  requiresEscrowCheck?: boolean; // if true, must check escrow not directly released
}

export const bookingTransitions: Record<BookingAction, TransitionRule> = {
  request: {
    from: [], // creation, no from
    to: "pending",
    permission: "request.create" as Permission,
    allowedRoles: ["client", "admin", "super_admin"],
    message: "رزرو جدید ثبت شد و در انتظار تایید است",
  },
  approve: {
    from: ["pending"],
    to: "confirmed",
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "رزرو توسط متخصص تایید شد",
  },
  reject: {
    from: ["pending"],
    to: "rejected",
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "رزرو توسط متخصص رد شد",
  },
  request_payment: {
    from: ["confirmed", "pending"],
    to: "payment_pending",
    permission: "payment.create" as Permission,
    allowedRoles: ["client", "admin", "super_admin"],
    message: "رزرو در انتظار پرداخت قرار گرفت",
  },
  confirm_payment: {
    from: ["payment_pending"],
    to: "paid",
    permission: "payment.verify" as Permission,
    allowedRoles: ["client", "financial_manager", "admin", "super_admin"],
    message: "پرداخت رزرو تایید و ثبت شد",
  },
  check_in: {
    from: ["confirmed", "paid"],
    to: "confirmed", // check-in does not change status, but logs SERVICE_STARTED proof
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "client", "admin", "super_admin"],
    message: "ثبت حضور (Check-in) انجام شد — Proof of Service",
  },
  start_service: {
    from: ["confirmed", "paid"],
    to: "in_progress",
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "انجام خدمت آغاز شد",
  },
  complete_service: {
    from: ["in_progress"],
    to: "waiting_confirmation", // HARDENED: NOT directly completed → settled, goes to waiting_confirmation
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "خدمت توسط متخصص تکمیل اعلام شد — در انتظار تایید مشتری (Customer Confirmation Window)",
    requiresEscrowCheck: true,
  },
  customer_confirm: {
    from: ["waiting_confirmation", "completed"],
    to: "customer_confirmed",
    permission: "request.update_own" as Permission,
    allowedRoles: ["client", "admin", "super_admin"],
    message: "اتمام کار توسط مشتری تایید شد",
  },
  auto_release: {
    from: ["waiting_confirmation"],
    to: "customer_confirmed",
    permission: "request.transition" as Permission,
    allowedRoles: ["admin", "super_admin"], // system auto-release via admin role
    message: "تایید خودکار پس از Safety Window — مشتری در مهلت مقرر اعتراض نکرد",
  },
  request_settlement: {
    from: ["customer_confirmed"],
    to: "waiting_settlement",
    permission: "settlement.request" as Permission,
    allowedRoles: ["specialist", "financial_manager", "admin", "super_admin"],
    message: "درخواست تسویه وجه رزرو ثبت شد",
  },
  settle: {
    from: ["waiting_settlement", "customer_confirmed"],
    to: "settled",
    permission: "settlement.manage" as Permission,
    allowedRoles: ["financial_manager", "admin", "super_admin"],
    message: "وجه رزرو با موفقیت تسویه شد",
  },
  // legacy alias
  confirm_completion: {
    from: ["waiting_confirmation", "completed"],
    to: "customer_confirmed",
    permission: "request.update_own" as Permission,
    allowedRoles: ["client", "admin", "super_admin"],
    message: "اتمام کار توسط مشتری تایید شد",
  },
  cancel_by_client: {
    from: ["pending", "confirmed", "payment_pending", "paid", "waiting_confirmation"],
    to: "cancelled",
    permission: "request.cancel_own" as Permission,
    allowedRoles: ["client", "admin", "super_admin"],
    message: "رزرو توسط مشتری لغو شد",
  },
  cancel_by_specialist: {
    from: ["pending", "confirmed", "payment_pending", "paid", "waiting_confirmation"],
    to: "cancelled",
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "رزرو توسط متخصص لغو شد",
  },
  expire: {
    from: ["pending", "confirmed", "payment_pending"],
    to: "expired",
    permission: "request.transition" as Permission,
    allowedRoles: ["admin", "super_admin"],
    message: "زمان رزرو منقضی شد",
  },
  open_dispute: {
    from: ["paid", "in_progress", "waiting_confirmation", "completed", "customer_confirmed"],
    to: "disputed",
    permission: "dispute.create" as Permission,
    allowedRoles: ["client", "specialist", "support_agent", "admin", "super_admin"],
    message: "اختلاف برای رزرو ثبت شد",
  },
  mark_no_show: {
    from: ["confirmed", "paid", "in_progress", "waiting_confirmation"],
    to: "no_show",
    permission: "request.transition" as Permission,
    allowedRoles: ["specialist", "client", "admin", "super_admin"],
    message: "عدم حضور ثبت شد — تاثیر بر امتیاز اعتماد",
  },
};

export interface BookingTransitionResult {
  allowed: boolean;
  nextStatus?: BookingStatus;
  message: string;
  audit: {
    action: BookingAction;
    oldStatus: BookingStatus | null;
    newStatus?: BookingStatus;
    at: string;
  };
}

export function transitionBooking(
  currentStatus: BookingStatus | null,
  action: BookingAction,
  actorRole: Role
): BookingTransitionResult {
  const rule = Object.hasOwn(bookingTransitions, action) ? bookingTransitions[action] : undefined;
  if (!rule) {
    return {
      allowed: false,
      message: "عملیات رزرو تعریف نشده است",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  if (action !== "request" && currentStatus && !rule.from.includes(currentStatus)) {
    return {
      allowed: false,
      message: `وضعیت فعلی (${currentStatus}) اجازه عملیات ${action} را نمی‌دهد. وضعیت‌های مجاز: ${rule.from.join(", ")}`,
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  if (!rule.allowedRoles.includes(actorRole)) {
    return {
      allowed: false,
      message: "نقش کاربری شما اجازه این عملیات رزرو را ندارد",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  const perm = requirePermission(actorRole, rule.permission as any);
  if (!perm.allowed) {
    return {
      allowed: false,
      message: perm.reason || "دسترسی غیرمجاز",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  // Secure escrow check: specialist cannot directly settle by marking completed
  if (rule.requiresEscrowCheck && actorRole === "specialist") {
    // Specialist marking completed should go to waiting_confirmation, NOT directly to settled
    // This is enforced by to: waiting_confirmation, not settled
  }

  return {
    allowed: true,
    nextStatus: rule.to,
    message: rule.message,
    audit: {
      action,
      oldStatus: currentStatus,
      newStatus: rule.to,
      at: new Date().toISOString(),
    },
  };
}

export function getAllowedBookingActions(status: BookingStatus, role: Role): BookingAction[] {
  return Object.entries(bookingTransitions)
    .filter(([action, rule]) => !isServerOwnedBookingAction(action) && rule.from.includes(status) && rule.allowedRoles.includes(role))
    .map(([action]) => action as BookingAction);
}

export function getBookingStatusLabel(status: BookingStatus): string {
  const labels: Record<BookingStatus, string> = {
    pending: "در انتظار تایید",
    confirmed: "تایید شده",
    payment_pending: "در انتظار پرداخت",
    paid: "پرداخت ثبت‌شده",
    in_progress: "در حال انجام",
    completed: "تکمیل شده توسط متخصص",
    waiting_confirmation: "در انتظار تایید مشتری",
    customer_confirmed: "تایید شده توسط مشتری",
    waiting_settlement: "در انتظار تسویه",
    settled: "تسویه شده",
    cancelled: "لغو شده",
    rejected: "رد شده",
    expired: "منقضی شده",
    disputed: "اختلاف - پرداخت مسدود",
    no_show: "عدم حضور",
  };
  return labels[status] || status;
}

// ─── TRUST LEVELS ─────────────────────────────────────────────────────────
export type TrustLevel = "trusted" | "reliable" | "normal" | "limited";

export function getTrustLevelFromScore(score: number): { level: TrustLevel; label: string; labelFa: string } {
  if (score >= 90) return { level: "trusted", label: "Trusted Booking Specialist", labelFa: "متخصص قابل اعتماد عالی" };
  if (score >= 75) return { level: "reliable", label: "Reliable", labelFa: "قابل اعتماد" };
  if (score >= 50) return { level: "normal", label: "Normal", labelFa: "معمولی" };
  return { level: "limited", label: "Limited Booking", labelFa: "رزرو محدود" };
}
