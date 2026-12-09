import { Badge, type BadgeVariant } from "@/components/ui/Badge";

export type RequestStatusKey =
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

export const REQUEST_STATUS_META: Record<string, { label: string; variant: BadgeVariant }> = {
  created: { label: "ثبت شده", variant: "default" },
  waiting_for_offers: { label: "در انتظار پیشنهاد", variant: "warning" },
  offers_received: { label: "پیشنهاد جدید", variant: "info" },
  specialist_selected: { label: "متخصص انتخاب شد", variant: "accent" },
  waiting_payment: { label: "در انتظار پرداخت", variant: "warning" },
  payment_confirmed: { label: "پرداخت ثبت شد", variant: "success" },
  contact_unlocked: { label: "هماهنگی طبق قرارداد", variant: "success" },
  service_started: { label: "در حال انجام", variant: "info" },
  service_completed: { label: "منتظر تایید شما", variant: "warning" },
  customer_confirmed: { label: "تایید شد", variant: "success" },
  waiting_settlement: { label: "در انتظار تسویه", variant: "warning" },
  settled: { label: "تسویه شد", variant: "success" },
  disputed: { label: "در حال بررسی اختلاف", variant: "danger" },
  cancelled: { label: "لغو شد", variant: "danger" },
};

export function getRequestStatusMeta(status: string): { label: string; variant: BadgeVariant } {
  return REQUEST_STATUS_META[status] ?? { label: status, variant: "default" };
}

export function StatusBadge({ status, size = "sm" }: { status: string; size?: "sm" | "md" }) {
  const meta = getRequestStatusMeta(status);
  return (
    <Badge variant={meta.variant} size={size}>
      {meta.label}
    </Badge>
  );
}
