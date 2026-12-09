"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { authHeaders } from "@/components/auth/session";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { showToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { Calendar } from "lucide-react";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface Booking {
  id: string;
  specialistId: string;
  serviceId: string;
  bookingDate: string;
  startTime: string;
  endTime: string;
  status: string;
  price: string;
  createdAt: string;
}

const statusMap: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  pending: { label: "در انتظار تایید متخصص", variant: "warning" },
  confirmed: { label: "تایید شده", variant: "info" },
  payment_pending: { label: "نیازمند بررسی پرداخت", variant: "warning" },
  paid: { label: "پرداخت ثبت‌شده", variant: "success" },
  in_progress: { label: "در حال انجام کار", variant: "info" },
  completed: { label: "تکمیل شده", variant: "success" },
  cancelled: { label: "لغو شده", variant: "danger" },
};

export default function ClientBookingsPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/bookings", { headers: authHeaders() });
        const json = await res.json();
        if (json.success) setBookings(json.data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleCancel = async (id: string) => {
    playClickTick();
    try {
      const res = await fetch(`/api/bookings/${id}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel_by_client" }),
      });
      const json = await res.json();
      if (json.success) {
        setBookings((prev) => prev.map((b) => (b.id === id ? { ...b, status: json.data.status } : b)));
      } else {
        showToast("error", json.message || "لغو رزرو انجام نشد");
      }
    } catch {
      showToast("error", "ارتباط برقرار نشد؛ وضعیت رزرو را دوباره بررسی کنید");
    }
  };

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/client/dashboard"
          backLabel="بازگشت به میز کار"
          title="رزروهای آنلاین و زمان‌بندی‌شده"
        />

        {loading ? (
          <div className="space-y-3"><CardSkeleton /><CardSkeleton /></div>
        ) : bookings.length === 0 ? (
          <div className="surface-card">
            <EmptyState icon={<Calendar size={32} />} title="رزرو آنلاینی ثبت نشده است" description="از صفحه هر متخصص می‌توانید زمان حضور دلخواه خود را رزرو کنید." />
          </div>
        ) : (
          <div className="space-y-3">
            {bookings.map((b) => {
              const meta = statusMap[b.status] || { label: b.status, variant: "default" as const };
              return (
                <div key={b.id} className="surface-card surface-card-hover p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="mb-1 text-sm font-bold text-text">{b.bookingDate} — از ساعت {b.startTime} تا {b.endTime}</div>
                      <div className="text-xs text-text-secondary">مبلغ برآورد خدمت: {formatToman(Number(b.price))}</div>
                      <div className="mt-2 text-[11px] text-text-faint">ثبت رزرو: {formatJalaliDate(b.createdAt)}</div>
                    </div>
                    <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    <Link href={`/chat?booking=${encodeURIComponent(b.id)}`} className="rounded-xl border border-border px-3 py-2 text-xs font-medium text-accent">گفتگو درباره رزرو</Link>
                    {(b.status === "pending" || b.status === "confirmed") && (
                      <Button size="sm" variant="outline" onClick={() => handleCancel(b.id)}>لغو رزرو</Button>
                    )}
                    {b.status === "payment_pending" && (
                      <p className="text-sm text-text-secondary">پرداخت آنلاین این رزرو فعال نیست. برای بررسی وضعیت با پشتیبانی تماس بگیرید.</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AppPage>
  );
}
