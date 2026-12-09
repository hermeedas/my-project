"use client";

import { useState, useEffect, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  MapPin,
  DollarSign,
  Star,
  CheckCircle,
  Phone,
  MessageSquare,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { showToast } from "@/components/ui/Toast";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { AppPage } from "@/components/layout/AppPage";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorState } from "@/components/ui/ErrorState";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { playClickTick, playEscrowTick } from "@/core/sound/soundEngine";

interface RequestData {
  id: string;
  title: string;
  description: string;
  categoryName: string;
  serviceName?: string;
  provinceName?: string;
  cityName?: string;
  address?: string;
  budgetMin?: number;
  budgetMax?: number;
  status: string;
  offerCount: number;
  attachments?: string[];
  isUrgent: boolean;
  createdAt: string;
  selectedSpecialistId?: string;
  selectedOffer?: {
    id: string;
    price: number;
    specialistName: string;
    specialistPhone?: string;
    estimatedDays: number;
  };
}

interface OfferData {
  id: string;
  specialistName: string;
  specialistRating: number;
  price: number;
  estimatedDays: number;
  description: string;
  status: string;
  createdAt: string;
}

export default function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [request, setRequest] = useState<RequestData | null>(null);
  const [offers, setOffers] = useState<OfferData[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [completing, setCompleting] = useState(false);

  const handleConfirmCompletion = async () => {
    setCompleting(true);
    playClickTick();
    try {
      const res = await fetch("/api/workflows/request-transition", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          requestId: id,
          currentStatus: request?.status,
          action: "confirm_completion",
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        playEscrowTick();
        showToast("success", "پایان کار با موفقیت تایید شد");
        setRequest((prev) => (prev ? { ...prev, status: "customer_confirmed" } : prev));
      } else {
        showToast("error", data.message || "خطا در تایید");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setCompleting(false);
    }
  };

  useEffect(() => {
    Promise.all([
      fetch(`/api/requests/${id}`, { headers: authHeaders() }).then((r) => r.json()),
      fetch(`/api/offers?requestId=${id}`, { headers: authHeaders() }).then((r) => r.json()),
    ])
      .then(([reqData, offData]) => {
        if (reqData.success) setRequest(reqData.data);
        if (offData.success) setOffers(offData.data.offers || []);
      })
      .catch(() => showToast("error", "خطا در دریافت اطلاعات"))
      .finally(() => setLoading(false));
  }, [id]);

  const handleAcceptOffer = async () => {
    if (!selectedOfferId) return;
    setProcessing(true);
    playClickTick();
    try {
      const res = await fetch(`/api/offers/${selectedOfferId}/accept`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        playEscrowTick();
        showToast("success", data.message || "متخصص انتخاب شد");
        setConfirmModal(false);
        const offer = offers.find((o) => o.id === selectedOfferId);
        setTimeout(() => {
          router.push(`/client/payment?request=${id}&offer=${selectedOfferId}&amount=${offer?.price}`);
        }, 800);
      } else {
        showToast("error", data.message || "خطا در پذیرش پیشنهاد");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setProcessing(false);
    }
  };

  if (loading) {
    return (
      <AppPage maxWidth="5xl">
        <p className="py-16 text-center text-sm text-text-muted">در حال بارگذاری اطلاعات سفارش...</p>
      </AppPage>
    );
  }

  if (!request) {
    return (
      <AppPage maxWidth="5xl">
        <ErrorState
          title="سفارش یافت نشد"
          description="این سفارش وجود ندارد یا به آن دسترسی ندارید."
          action={
            <Link href="/client/dashboard">
              <Button variant="outline">بازگشت به میز کار</Button>
            </Link>
          }
        />
      </AppPage>
    );
  }

  const isPaid = ["payment_confirmed", "contact_unlocked", "service_started", "service_completed", "customer_confirmed", "waiting_settlement", "settled"].includes(request.status);
  const canAcceptOffer = ["waiting_for_offers", "offers_received"].includes(request.status);

  return (
    <AppPage maxWidth="5xl">
      <div className="space-y-6">
        <PageHeader backHref="/client/requests" backLabel="بازگشت به لیست سفارش‌ها" title="جزئیات و پیگیری سفارش" />

        <div className="surface-card p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div className="flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge status={request.status} />
                {request.isUrgent && <Badge variant="danger">فوری</Badge>}
                <Badge variant="default">{request.categoryName}</Badge>
              </div>
              <h1 className="mb-2 text-xl font-bold text-text">{request.title}</h1>
              <p className="text-xs leading-relaxed text-text-secondary sm:text-sm">{request.description}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-zinc-800/80 text-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center">
                <MapPin size={16} />
              </div>
              <div>
                <div className="text-[10px] text-text-secondary">موقعیت</div>
                <div className="font-bold text-white">
                  {request.provinceName || "سراسر کشور"} {request.cityName && `، ${request.cityName}`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
                <DollarSign size={16} />
              </div>
              <div>
                <div className="text-[10px] text-text-secondary">بازه بودجه</div>
                <div className="font-bold text-emerald-400">
                  {formatToman(request.budgetMin ?? 0)} — {formatToman(request.budgetMax ?? 0)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
                <Clock size={16} />
              </div>
              <div>
                <div className="text-[10px] text-text-secondary">تاریخ ثبت</div>
                <div className="font-bold text-white">
                  {formatJalaliDate(request.createdAt)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Selected Specialist (if paid) */}
        {isPaid && request.selectedOffer && (
          <div className="rounded-2xl border border-success/30 bg-success/8 p-6">
            <div className="flex items-center gap-3 mb-4">
              <ShieldCheck size={22} className="text-emerald-400" />
              <div>
                <h2 className="text-sm font-bold text-text">پرداخت ثبت شد • هماهنگی طبق قرارداد</h2>
                <p className="mt-0.5 text-xs text-text-muted">اطلاعات تماس فقط در صورت اجازه سیاست قرارداد نمایش داده می‌شود</p>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-surface-muted p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-text">{request.selectedOffer.specialistName}</div>
                  <div className="text-[10px] text-text-muted">متخصص منتخب</div>
                </div>
                <div className="text-left">
                  <div className="text-sm font-bold text-success">
                    {formatToman(request.selectedOffer.price)}
                  </div>
                    <div className="text-[10px] text-text-muted">مبلغ قرارداد</div>
                </div>
              </div>

              {request.selectedOffer.specialistPhone && (
                <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                  <a
                    href={`tel:${request.selectedOffer.specialistPhone}`}
                    className="flex items-center justify-center gap-2 rounded-xl bg-success px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#059669]"
                  >
                    <Phone size={14} />
                    تماس مستقیم
                  </a>
                  <Link
                    href={`/chat?request=${encodeURIComponent(request.id)}`}
                    className="flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-accent-hover"
                  >
                    <MessageSquare size={14} />
                    چت درون‌برنامه
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Offers list */}
        {canAcceptOffer && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-text">
                پیشنهادهای دریافت شده ({offers.length.toLocaleString("fa-IR")})
              </h2>
            </div>

            {offers.length === 0 ? (
              <div className="surface-card p-8 text-center text-xs text-text-muted">
                در انتظار ارسال پیشنهاد توسط متخصصان واجد شرایط...
              </div>
            ) : (
              <div className="space-y-3">
                {offers.map((offer) => (
                  <div
                    key={offer.id}
                    className="surface-card surface-card-hover card-lift p-5"
                  >
                    <div className="mb-3 flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/30 bg-accent/20 text-sm font-bold text-accent-bright">
                          {offer.specialistName?.[0] || "م"}
                        </div>
                        <div>
                          <div className="text-sm font-bold text-text">{offer.specialistName}</div>
                          <div className="flex items-center gap-1 text-xs text-warning">
                            <Star size={11} className="fill-warning" />
                            {offer.specialistRating?.toFixed(1) || "۵.۰"}
                          </div>
                        </div>
                      </div>
                      <div className="text-left">
                        <div className="text-base font-bold text-success">
                          {formatToman(offer.price)}
                        </div>
                        <div className="text-[10px] text-text-muted">مدت: {offer.estimatedDays} روز</div>
                      </div>
                    </div>

                    <p className="mb-4 text-xs leading-relaxed text-text-secondary">{offer.description}</p>

                    <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                      <Button
                        size="sm"
                        className="cta-shine"
                        onClick={() => {
                          setSelectedOfferId(offer.id);
                          setConfirmModal(true);
                        }}
                      >
                        <CheckCircle size={13} className="ml-1" />
                        پذیرش و پرداخت امن
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Workflow Action Buttons */}
        {request.status === "service_completed" && (
          <div className="surface-card p-6 text-center">
            <h3 className="mb-1 text-sm font-bold text-text">خدمات به پایان رسید</h3>
            <p className="mb-4 text-xs text-text-muted">
              در صورت رضایت کامل، پایان کار را تایید نمایید تا تسویه با متخصص انجام شود.
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="success" size="sm" onClick={handleConfirmCompletion} loading={completing}>
                <CheckCircle size={14} className="ml-1" />
                تایید نهایی پایان کار
              </Button>
              <Link href={`/client/requests/${request.id}/dispute`}>
                <Button variant="danger" size="sm">
                  ثبت اختلاف و شکایت
                </Button>
              </Link>
            </div>
          </div>
        )}
      </div>

      <Modal open={confirmModal} onClose={() => setConfirmModal(false)} title="تایید پذیرش پیشنهاد" size="sm">
        <div className="space-y-4 py-2">
          <div className="text-xs text-zinc-300 leading-relaxed">
            با پذیرش این پیشنهاد، قرارداد خدمت با کارمزد شفاف ثبت می‌شود. پرداخت طبق سیاست همان خدمت از درگاه معتبر انجام می‌گردد.
          </div>
          <div className="flex gap-2">
            <Button className="flex-1 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl" loading={processing} onClick={handleAcceptOffer}>
              تایید و انتقال به درگاه
            </Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setConfirmModal(false)}>
              انصراف
            </Button>
          </div>
        </div>
      </Modal>
    </AppPage>
  );
}
