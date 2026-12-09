"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Clock, Calendar, CheckCircle, AlertCircle } from "lucide-react";

// ─── CUSTOMER BOOKING WIDGET ──────────────────────────────────────────────
// Shows on specialist profile if booking enabled.
// Flow: Select service → Date → Time → Confirm → Payment (if needed)
// Fully optional: if booking disabled, nothing is shown.

interface Slot {
  date: string;
  startTime: string;
  endTime: string;
  isAvailable: boolean;
  reason?: string;
}

interface BookingWidgetProps {
  specialistId: string;
  services?: { id: string; name: string }[]; // from specialist services
}

export function BookingWidget({ specialistId, services = [] }: BookingWidgetProps) {
  const [isBookingEnabled, setIsBookingEnabled] = useState<boolean | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [nextAvailable, setNextAvailable] = useState<Slot | null>(null);
  const [selectedService, setSelectedService] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().slice(0,10));
  const [selectedTime, setSelectedTime] = useState<string>("");
  const [loadedAvailabilityKey, setLoadedAvailabilityKey] = useState<string | null>(null);
  const availabilityKey = `${specialistId}:${selectedService}`;
  const loading = loadedAvailabilityKey !== availabilityKey;
  const [bookingLoading, setBookingLoading] = useState(false);
  const [message, setMessage] = useState<string>("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const requestKey = `${specialistId}:${selectedService}`;

    const load = async () => {
      try {
        const from = new Date().toISOString().slice(0, 10);
        const toDate = new Date();
        toDate.setUTCDate(toDate.getUTCDate() + 7);
        const to = toDate.toISOString().slice(0, 10);
        const url = `/api/specialists/${specialistId}/availability?from=${from}&to=${to}${selectedService ? `&serviceId=${encodeURIComponent(selectedService)}` : ""}`;
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!active) return;
        if (!response.ok || !result.success) throw new Error("AVAILABILITY_UNAVAILABLE");
        setIsBookingEnabled(Boolean(result.data.isBookingEnabled));
        setSlots(result.data.isBookingEnabled ? result.data.slots || [] : []);
        setNextAvailable(result.data.nextAvailable || null);
      } catch {
        if (active) {
          setIsBookingEnabled(false);
          setSlots([]);
          setNextAvailable(null);
        }
      } finally {
        if (active) setLoadedAvailabilityKey(requestKey);
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [specialistId, selectedService]);

  const handleBooking = async () => {
    if (!selectedService || !selectedDate || !selectedTime) {
      setMessage("لطفا خدمت، تاریخ و ساعت را انتخاب کنید");
      return;
    }
    setBookingLoading(true);
    setMessage("");
    try {
      // Session is an HttpOnly cookie — no manual Authorization header needed.
      // The browser sends the cookie automatically with same-origin requests.
      const headers: Record<string,string> = { "Content-Type": "application/json" };
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers,
        body: JSON.stringify({
          specialistId,
          serviceId: selectedService,
          bookingDate: selectedDate,
          startTime: selectedTime,
          clientNotes: "",
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage(`✅ ${json.message} — رزرو شما ثبت شد`);
        // Refresh slots
        setSlots(prev => prev.filter(s => !(s.date === selectedDate && s.startTime === selectedTime)));
        setSelectedTime("");
      } else {
        setMessage(`❌ ${json.message || "خطا در ثبت رزرو"}`);
      }
    } catch {
      setMessage("❌ خطا در ارتباط با سرور");
    } finally {
      setBookingLoading(false);
    }
  };

  if (loading) return null; // Don't show anything while loading
  if (isBookingEnabled === false) return null; // Phase 5: اگر فعال نبود هیچ چیزی نمایش داده نشود

  return (
    <div className="bg-surface border border-border rounded-3xl p-6 mt-6">
      <div className="flex items-center gap-2 mb-4">
        <Calendar size={20} className="text-accent" />
        <h3 className="font-bold text-lg">رزرو آنلاین</h3>
        <Badge variant="success" className="mr-2">
          <CheckCircle size={12} className="ml-1" />
          فعال
        </Badge>
      </div>

      {nextAvailable && (
        <div className="mb-4 p-3 bg-success/10 border border-success/20 rounded-lg text-sm flex items-center gap-2">
          <Clock size={14} />
          <span>نزدیک‌ترین زمان آزاد: {nextAvailable.date} ساعت {nextAvailable.startTime}</span>
          <Badge variant="info">امروز در دسترس</Badge>
        </div>
      )}

      {message && (
        <div className="mb-4 p-3 rounded-lg border text-sm" style={{ background: message.startsWith("✅") ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)" }}>
          {message}
        </div>
      )}

      <div className="space-y-4">
        {/* Step 1: Service */}
        <div>
          <label className="text-sm font-medium" htmlFor="booking-bookingwidget-f1">۱. انتخاب خدمت</label>
          <select id="booking-bookingwidget-f1"
            value={selectedService}
            onChange={(e) => { setSelectedService(e.target.value); setSelectedTime(""); setSlots([]); }}
            className="w-full mt-1 border rounded-lg p-2.5 bg-bg"
          >
            <option value="">— خدمت را انتخاب کنید —</option>
            {services.map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>

        {/* Step 2: Date */}
        <div>
          <label className="text-sm font-medium" htmlFor="booking-bookingwidget-f2">۲. انتخاب تاریخ</label>
          {/* Labelled by the sibling <label htmlFor> above. */}
          {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
          <input id="booking-bookingwidget-f2"
            type="date"
            value={selectedDate}
            onChange={(e) => { setSelectedDate(e.target.value); setSelectedTime(""); }}
            min={new Date().toISOString().slice(0,10)}
            max={(() => { const maxDate = new Date(); maxDate.setUTCDate(maxDate.getUTCDate() + 7); return maxDate.toISOString().slice(0, 10); })()}
            className="w-full mt-1 border rounded-lg p-2.5 bg-bg"
          />
        </div>

        {/* Step 3: Time slots */}
        <div>
          <span className="text-sm font-medium">۳. زمان‌های آزاد</span>
          {slots.length === 0 ? (
            <div className="mt-2 p-4 border rounded-lg text-center text-sm text-muted-foreground">
              <AlertCircle size={20} className="mx-auto mb-2" />
              برای این تاریخ زمانی آزاد یافت نشد. تاریخ دیگری انتخاب کنید.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-2">
              {slots.filter(s => s.date === selectedDate).map(slot => (
                <button
                  key={`${slot.date}-${slot.startTime}`}
                  onClick={() => setSelectedTime(slot.startTime)}
                  className={`p-2 rounded-lg border text-sm transition ${
                    selectedTime === slot.startTime
                      ? "bg-accent text-white border-accent"
                      : "bg-bg hover:bg-accent/10 border-border"
                  }`}
                >
                  {slot.startTime}
                </button>
              ))}
            </div>
          )}
        </div>

        <Button onClick={handleBooking} disabled={bookingLoading || !selectedService || !selectedTime} className="w-full">
          {bookingLoading ? "در حال ثبت..." : "ثبت رزرو"}
        </Button>

        <p className="text-xs text-muted-foreground text-center">
          رزرو شما با قرارداد و پرداخت محافظت‌شده کاریکسو پیگیری می‌شود. در صورت اختلاف، تسویه تا تصمیم طبق سیاست متوقف می‌شود.
        </p>
      </div>
    </div>
  );
}
