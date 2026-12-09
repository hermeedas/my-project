"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Workflow, ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import {
  getAllowedRequestActions,
  type RequestAction,
  type RequestStatus,
} from "@/core/workflows/requestStateMachine";
import type { Role } from "@/core/auth/rbac";

const actionLabels: Record<RequestAction, string> = {
  publish: "انتشار درخواست",
  receive_offer: "ثبت پیشنهاد",
  select_specialist: "انتخاب متخصص",
  request_payment: "رفتن به پرداخت",
  confirm_payment: "تایید پرداخت",
  unlock_contact: "آزادسازی اطلاعات تماس",
  start_service: "شروع خدمات",
  complete_service: "اعلام تکمیل خدمات",
  confirm_completion: "تایید پایان کار",
  request_settlement: "درخواست تسویه",
  settle: "تسویه نهایی",
  open_dispute: "ثبت اختلاف",
  cancel: "لغو درخواست",
  expire: "انقضای درخواست",
};

const destructiveActions: RequestAction[] = ["cancel", "open_dispute"];

interface Props {
  requestId: string;
  status: RequestStatus;
  role: Role;
  onTransitioned?: (nextStatus: RequestStatus) => void;
}

export function RequestWorkflowActions({ requestId, status, role, onTransitioned }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState<RequestAction | null>(null);
  const [loading, setLoading] = useState(false);

  // Payment is fully system-driven: manual request_payment/confirm_payment
  // actions are removed for customers (payment page + gateway handle it).
  const actions = useMemo(
    () =>
      getAllowedRequestActions(status, role).filter(
        (a) =>
          a !== "receive_offer" &&
          !(role === "client" && (a === "request_payment" || a === "confirm_payment"))
      ),
    [status, role]
  );

  if (actions.length === 0) return null;

  const handleSelectSpecialist = () => {
    router.push(`/explore?request=${encodeURIComponent(requestId)}`);
  };

  const runAction = async () => {
    if (!pending) return;
    if (pending === "select_specialist") {
      handleSelectSpecialist();
      setPending(null);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/workflows/request-transition", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ requestId, currentStatus: status, action: pending }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        showToast("success", data.message);
        onTransitioned?.(data.data.nextStatus as RequestStatus);
      } else {
        showToast("error", data.message || "این عملیات مجاز نیست");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
      setPending(null);
    }
  };

  return (
    <div className="bg-surface border border-border rounded-3xl p-6">
      <div className="flex items-center gap-2 mb-4">
        <Workflow size={18} className="text-accent" />
        <h3 className="font-bold">اقدامات مجاز در این مرحله</h3>
        <Badge variant="default" size="sm">{actions.length.toLocaleString("fa-IR")} عملیات</Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {actions.map((action) => (
          <Button
            key={action}
            variant={destructiveActions.includes(action) ? "danger" : "secondary"}
            className="justify-between"
            onClick={() => {
              // M14.1: selecting a specialist is a single click straight into
              // the marketplace — no unnecessary confirmation modal.
              if (action === "select_specialist") {
                handleSelectSpecialist();
                return;
              }
              setPending(action);
            }}
          >
            {actionLabels[action]}
            <ChevronLeft size={16} />
          </Button>
        ))}
      </div>

      <p className="text-xs text-text-muted mt-4 leading-relaxed">
        تمام تغییرات وضعیت با بررسی نقش کاربری و مجوزها انجام و در گزارش حسابرسی ثبت می‌شود.
      </p>

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={runAction}
        title={pending ? `${actionLabels[pending]}؟` : ""}
        description="این عملیات وضعیت درخواست را تغییر می‌دهد."
        confirmText="تایید و اجرا"
        variant={pending && destructiveActions.includes(pending) ? "danger" : "warning"}
        loading={loading}
      />
    </div>
  );
}
