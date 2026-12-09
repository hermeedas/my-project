// ─── KARIXO REQUEST WORKFLOW STATE MACHINE ────────────────────────────────
// Every request status transition is validated through this module.

import type { Role, Permission } from "@/core/auth/rbac";
import { requirePermission } from "@/core/auth/rbac";

export type RequestStatus =
  | "created"
  | "waiting_for_offers"
  | "offers_received"
  | "specialist_selected"
  | "waiting_payment"
  | "payment_confirmed"
  | "contact_unlocked"
  | "service_started"
  | "service_completed"
  | "customer_confirmed"
  | "waiting_settlement"
  | "settled"
  | "disputed"
  | "cancelled";

export type RequestAction =
  | "publish"
  | "receive_offer"
  | "select_specialist"
  | "request_payment"
  | "confirm_payment"
  | "unlock_contact"
  | "start_service"
  | "complete_service"
  | "request_settlement"
  | "settle"
  | "open_dispute"
  | "confirm_completion"
  | "cancel"
  | "expire";

interface TransitionRule {
  from: RequestStatus[];
  to: RequestStatus;
  permission: Permission;
  allowedRoles: Role[];
  message: string;
}

export const requestTransitions: Record<RequestAction, TransitionRule> = {
  publish: {
    from: ["created"],
    to: "waiting_for_offers",
    permission: "request.update_own",
    allowedRoles: ["client", "admin", "super_admin"],
    message: "درخواست منتشر شد و در انتظار پیشنهاد متخصصین است",
  },
  receive_offer: {
    from: ["waiting_for_offers", "offers_received"],
    to: "offers_received",
    permission: "offer.create",
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "پیشنهاد جدید دریافت شد",
  },
  select_specialist: {
    from: ["waiting_for_offers", "offers_received"],
    to: "specialist_selected",
    permission: "offer.accept",
    allowedRoles: ["client", "admin", "super_admin"],
    message: "متخصص انتخاب شد",
  },
  request_payment: {
    from: ["specialist_selected"],
    to: "waiting_payment",
    permission: "payment.create",
    allowedRoles: ["client", "admin", "super_admin"],
    message: "درخواست در انتظار پرداخت قرار گرفت",
  },
  confirm_payment: {
    from: ["waiting_payment", "specialist_selected", "service_completed", "customer_confirmed", "contact_unlocked", "service_started"],
    to: "payment_confirmed",
    permission: "payment.verify",
    allowedRoles: ["client", "financial_manager", "admin", "super_admin"],
    message: "پرداخت تایید شد",
  },
  unlock_contact: {
    from: ["payment_confirmed", "specialist_selected"],
    to: "contact_unlocked",
    permission: "payment.verify",
    allowedRoles: ["client", "financial_manager", "admin", "super_admin"],
    message: "اطلاعات تماس آزاد شد",
  },
  start_service: {
    from: ["contact_unlocked", "payment_confirmed", "specialist_selected"],
    to: "service_started",
    permission: "request.transition",
    allowedRoles: ["specialist", "client", "admin", "super_admin"],
    message: "خدمات آغاز شد",
  },
  complete_service: {
    from: ["service_started", "contact_unlocked"],
    to: "service_completed",
    permission: "request.transition",
    allowedRoles: ["specialist", "admin", "super_admin"],
    message: "خدمات توسط متخصص تکمیل شد",
  },
  confirm_completion: {
    from: ["service_completed"],
    to: "customer_confirmed",
    permission: "request.update_own",
    allowedRoles: ["client", "admin", "super_admin"],
    message: "پایان کار توسط شما تایید شد",
  },
  request_settlement: {
    from: ["service_completed", "customer_confirmed"],
    to: "waiting_settlement",
    permission: "settlement.request",
    allowedRoles: ["specialist", "financial_manager", "admin", "super_admin"],
    message: "درخواست تسویه ثبت شد",
  },
  settle: {
    from: ["waiting_settlement"],
    to: "settled",
    permission: "settlement.manage",
    allowedRoles: ["financial_manager", "admin", "super_admin"],
    message: "تسویه انجام شد",
  },
  open_dispute: {
    from: ["waiting_payment", "payment_confirmed", "contact_unlocked", "service_started", "service_completed", "waiting_settlement"],
    to: "disputed",
    permission: "dispute.create",
    allowedRoles: ["client", "specialist", "support_agent", "admin", "super_admin"],
    message: "اختلاف ثبت شد و روند بررسی آغاز گردید",
  },
  cancel: {
    from: ["created", "waiting_for_offers", "offers_received", "specialist_selected", "waiting_payment"],
    to: "cancelled",
    permission: "request.cancel_own",
    allowedRoles: ["client", "admin", "super_admin"],
    message: "درخواست لغو شد",
  },
  expire: {
    from: ["created", "waiting_for_offers", "offers_received"],
    to: "cancelled",
    permission: "request.cancel_own",
    allowedRoles: ["admin", "super_admin"],
    message: "درخواست به دلیل عدم فعالیت منقضی شد",
  },
};

export interface TransitionResult {
  allowed: boolean;
  nextStatus?: RequestStatus;
  message: string;
  audit: {
    action: RequestAction;
    oldStatus: RequestStatus;
    newStatus?: RequestStatus;
    at: string;
  };
}

export function transitionRequest(
  currentStatus: RequestStatus,
  action: RequestAction,
  actorRole: Role
): TransitionResult {
  const rule = requestTransitions[action];

  if (!rule) {
    return {
      allowed: false,
      message: "عملیات درخواستی تعریف نشده است",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  if (!rule.from.includes(currentStatus)) {
    return {
      allowed: false,
      message: "وضعیت فعلی اجازه انجام این عملیات را نمی‌دهد",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  if (!rule.allowedRoles.includes(actorRole)) {
    return {
      allowed: false,
      message: "نقش کاربری شما اجازه انجام این عملیات را ندارد",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
  }

  const permission = requirePermission(actorRole, rule.permission);
  if (!permission.allowed) {
    return {
      allowed: false,
      message: permission.reason || "دسترسی غیرمجاز",
      audit: { action, oldStatus: currentStatus, at: new Date().toISOString() },
    };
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

export function getAllowedRequestActions(status: RequestStatus, role: Role): RequestAction[] {
  return Object.entries(requestTransitions)
    .filter(([, rule]) => rule.from.includes(status) && rule.allowedRoles.includes(role))
    .map(([action]) => action as RequestAction);
}
