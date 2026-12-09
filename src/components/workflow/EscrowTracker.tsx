"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, Check } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { getEscrowStatusLabel, type EscrowStatus } from "@/core/workflows/escrowStateMachine";
import { formatToman } from "@/core/utils/jalali";

const ESCROW_STEPS: { key: EscrowStatus; label: string }[] = [
  { key: "created", label: "ایجاد" },
  { key: "payment_pending", label: "انتظار پرداخت" },
  { key: "paid", label: "پرداخت" },
  { key: "held_in_escrow", label: "پرداخت محافظت‌شده" },
  { key: "service_completed", label: "تکمیل خدمات" },
  { key: "release_requested", label: "درخواست تسویه" },
  { key: "settled", label: "تسویه" },
];

interface EscrowData {
  status: EscrowStatus;
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
}

export function EscrowTracker({ requestId }: { requestId: string }) {
  const [escrow, setEscrow] = useState<EscrowData | null>(null);
  const [loading, setLoading] = useState(true);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/payments/escrow/${requestId}`)
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setEscrow(d.data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setLoading(false);
          setChecked(true);
        }
      });
    return () => {
      active = false;
    };
  }, [requestId]);

  if (loading) {
    return <Skeleton className="h-36 w-full rounded-3xl" />;
  }

  if (!escrow) return null;

  const currentIndex = ESCROW_STEPS.findIndex((s) => s.key === escrow.status);
  const isTerminal = ["settled", "refunded", "disputed", "cancelled"].includes(escrow.status);

  return (
    <div className="bg-surface border border-border rounded-3xl p-6">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-success" />
          <h3 className="font-bold">پرداخت محافظت‌شده</h3>
        </div>
        <Badge variant={isTerminal ? "default" : "success"} size="sm">
          {getEscrowStatusLabel(escrow.status)}
        </Badge>
      </div>

      {/* Progress steps */}
      <div className="flex items-center mb-6" dir="rtl">
        {ESCROW_STEPS.map((step, index) => {
          const done = !isTerminal && index <= currentIndex;
          const isCurrent = index === currentIndex;
          return (
            <div key={step.key} className="flex items-center flex-1 last:flex-none">
              <div className="flex flex-col items-center">
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold border transition-all ${
                    done
                      ? "bg-success border-success text-bg"
                      : "bg-bg border-border-light text-text-muted"
                  } ${isCurrent ? "ring-4 ring-success/20" : ""}`}
                >
                  {done ? <Check size={14} /> : (index + 1).toLocaleString("fa-IR")}
                </div>
                <span
                  className={`text-[9px] mt-1.5 whitespace-nowrap ${
                    done ? "text-success" : "text-text-faint"
                  }`}
                >
                  {step.label}
                </span>
              </div>
              {index < ESCROW_STEPS.length - 1 && (
                <div
                  className={`flex-1 h-0.5 mx-1 mb-5 ${
                    !isTerminal && index < currentIndex ? "bg-success" : "bg-surface-hover"
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Financial breakdown */}
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="bg-bg border border-border rounded-2xl p-3">
          <div className="text-xs text-text-muted mb-1">مبلغ کل</div>
          <div className="font-bold text-sm text-accent">{formatToman(escrow.amount)}</div>
        </div>
        <div className="bg-bg border border-border rounded-2xl p-3">
          <div className="text-xs text-text-muted mb-1">کمیسیون</div>
          <div className="font-bold text-sm text-warning">{formatToman(escrow.commissionAmount)}</div>
        </div>
        <div className="bg-bg border border-border rounded-2xl p-3">
          <div className="text-xs text-text-muted mb-1">سهم متخصص</div>
          <div className="font-bold text-sm text-success">{formatToman(escrow.settlementAmount)}</div>
        </div>
      </div>

      {checked && (
        <p className="text-[10px] text-text-faint mt-4 leading-relaxed">
          پرداخت ثبت‌شده است. تسویه متخصص جدا از پرداخت و طبق سیاست قرارداد انجام می‌شود.
        </p>
      )}
    </div>
  );
}
