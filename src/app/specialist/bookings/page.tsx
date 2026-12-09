"use client";

import { useState, useEffect } from "react";
import { authHeaders } from "@/components/auth/session";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { Calendar } from "lucide-react";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import { showToast } from "@/components/ui/Toast";

interface Booking {
  id: string;
  serviceId: string;
  bookingDate: string;
  startTime: string;
  endTime: string;
  status: string;
  price: string;
  clientNotes?: string;
  createdAt: string;
}

const statusMap: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  pending: { label: "در انتظار بررسی شما", variant: "warning" },
  confirmed: { label: "تایید شده توسط شما", variant: "info" },
  paid: { label: "پرداخت ثبت‌شده", variant: "success" },
  in_progress: { label: "در حال اجرا", variant: "info" },
  completed: { label: "تکمیل و تسویه شده", variant: "success" },
};

export default function SpecialistBookingsPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");

  useEffect(() => {
    const load = async () => {
      try {
        const url = filter === "all" ? "/api/bookings" : `/api/bookings?status=${filter}`;
        const res = await fetch(url, { headers: authHeaders() });
        const json = await res.json();
        if (json.success) setBookings(json.data);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [filter]);

  const handleAction = async (id: string, action: string) => {
    playClickTick();
    try {
      const res = await fetch(`/api/bookings/${id}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (json.success) {
        playSuccessChime();
        setBookings((prev) => prev.map((b) => (b.id === id ? { ...b, status: json.data.status } : b)));
      } else {
        showToast("error", json.message || "خطا در انجام عملیات");
      }
    } catch {}
  };

  return (
    <AppPage maxWidth="5xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/specialist/dashboard"
          backLabel="بازگشت به میز کار"
          title="مدیریت رزروهای تقویمی"
        />

        <div className="flex flex-wrap gap-2">
          {[
            { key: "all", label: "همه رزروها" },
            { key: "pending", label: "در انتظار تایید" },
            { key: "confirmed", label: "تایید شده" },
            { key: "paid", label: "پرداخت ثبت‌شده" },
            { key: "in_progress", label: "در حال انجام" },
            { key: "completed", label: "تکمیل شده" },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                playClickTick();
                setFilter(f.key);
              }}
              className={`cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-bold transition-all ${
                filter === f.key
                  ? "bg-accent text-white shadow-sm"
                  : "border border-border bg-surface text-text-muted hover:text-text"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-3"><CardSkeleton /><CardSkeleton /></div>
        ) : bookings.length === 0 ? (
          <div className="surface-card">
            <EmptyState icon={<Calendar size={32} />} title="رزروی در این وضعیت یافت نشد" />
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
                      <div className="text-xs text-text-secondary">مبلغ توافق‌شده: <span className="font-bold text-success">{formatToman(Number(b.price))}</span></div>
                      {b.clientNotes && <div className="mt-1 text-xs text-text-muted">یادداشت کارفرما: {b.clientNotes}</div>}
                      <div className="mt-2 text-[11px] text-text-faint">ثبت درخواست: {formatJalaliDate(b.createdAt)}</div>
                    </div>
                    <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
                    {b.status === "pending" && (
                      <>
                        <Button size="sm" variant="success" onClick={() => handleAction(b.id, "approve")}>تایید و پذیرش رزرو</Button>
                        <Button size="sm" variant="outline" onClick={() => handleAction(b.id, "reject")}>رد رزرو</Button>
                      </>
                    )}
                    {b.status === "confirmed" && (
                      <Button size="sm" onClick={() => handleAction(b.id, "start_service")}>شروع خدمت</Button>
                    )}
                    {b.status === "in_progress" && (
                      <Button size="sm" variant="success" onClick={() => handleAction(b.id, "complete_service")}>تکمیل خدمت و ثبت اتمام</Button>
                    )}
                    {(b.status === "pending" || b.status === "confirmed") && (
                      <Button size="sm" variant="outline" className="text-danger" onClick={() => handleAction(b.id, "cancel_by_specialist")}>لغو رزرو</Button>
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
