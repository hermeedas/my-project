"use client";

import { useState, useEffect, use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { authHeaders } from "@/components/auth/session";
import { MapPin, DollarSign, Send, AlertCircle, CheckCircle, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Alert } from "@/components/ui/Alert";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { showToast } from "@/components/ui/Toast";
import { formatToman } from "@/core/utils/jalali";
import { playClickTick } from "@/core/sound/soundEngine";

interface OpportunityData {
  id: string;
  title: string;
  description: string;
  categoryName: string;
  provinceName?: string;
  cityName?: string;
  budgetMin?: number;
  budgetMax?: number;
  isUrgent: boolean;
  offerCount: number;
  createdAt: string;
  attachments?: string[];
  status: string;
}

interface MyOffer {
  id: string;
  requestId: string;
  price: number;
  estimatedDays: number | null;
  description: string | null;
  attachments: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export default function OpportunityDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();

  const [opportunity, setOpportunity] = useState<OpportunityData | null>(null);
  const [myOffer, setMyOffer] = useState<MyOffer | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(false);
  const [offer, setOffer] = useState({
    price: "",
    estimatedDays: "",
    description: "",
  });
  const [attachments, setAttachments] = useState<string[]>([]);

  const load = () => {
    Promise.all([
      fetch(`/api/requests/${id}`, { headers: authHeaders() }).then((r) => r.json()),
      fetch(`/api/offers`, { headers: authHeaders() }).then((r) => r.json()),
    ])
      .then(([reqData, offersData]) => {
        if (reqData.success) {
          setOpportunity(reqData.data);
          setOffer({
            price: String(reqData.data.budgetMax ?? ""),
            estimatedDays: "",
            description: "",
          });
        }
        if (offersData.success) {
          const mine = (offersData.data.offers || []).find(
            (o: MyOffer) => o.requestId === id
          );
          if (mine) {
            setMyOffer(mine);
            setAttachments(mine.attachments || []);
            if (searchParams.get("edit") === "1") {
              setOffer({
                price: String(mine.price),
                estimatedDays: String(mine.estimatedDays ?? ""),
                description: mine.description ?? "",
              });
            }
          }
        }
      })
      .catch(() => showToast("error", "خطا در دریافت اطلاعات"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offer.price || !offer.description) {
      showToast("error", "قیمت و توضیحات الزامی هستند");
      return;
    }
    setSubmitting(true);
    playClickTick();
    try {
      const res = await fetch("/api/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          requestId: id,
          price: Number(offer.price),
          estimatedDays: Number(offer.estimatedDays) || 1,
          description: offer.description,
          attachments,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "پیشنهاد شما با موفقیت ثبت شد. منتظر پاسخ کارفرما باشید.");
        setTimeout(() => router.push("/specialist/offers"), 1000);
      } else {
        showToast("error", data.message || "خطا در ثبت پیشنهاد");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOffer = async () => {
    if (!myOffer) return;
    try {
      const res = await fetch(`/api/offers/${myOffer.id}/cancel`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "پیشنهاد شما پس گرفته شد");
        setCancelTarget(false);
        load();
      } else {
        showToast("error", data.message || "خطا در لغو پیشنهاد");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  if (loading) {
    return (
      <AppPage maxWidth="5xl">
        <p className="py-16 text-center text-sm text-text-muted">در حال بارگذاری جزئیات پروژه...</p>
      </AppPage>
    );
  }

  if (!opportunity) {
    return (
      <AppPage maxWidth="5xl">
        <ErrorState
          title="فرصت شغلی یافت نشد"
          description="این درخواست وجود ندارد یا دیگر در بازار باز نیست."
          action={
            <Link href="/specialist/dashboard">
              <Button variant="outline">بازگشت به داشبورد</Button>
            </Link>
          }
        />
      </AppPage>
    );
  }

  const isMarketplace = ["waiting_for_offers", "offers_received"].includes(opportunity.status);
  const isAccepted = myOffer?.status === "accepted";
  const isPending = myOffer?.status === "pending";

  return (
    <AppPage maxWidth="5xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/specialist/opportunities"
          backLabel="بازگشت به فرصت‌ها"
          title="جزئیات درخواست کارفرما"
        />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <div className="surface-card p-6">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="info">{opportunity.categoryName}</Badge>
                {opportunity.isUrgent && <Badge variant="danger">فوری</Badge>}
                <Badge variant="default">
                  {opportunity.offerCount.toLocaleString("fa-IR")} پیشنهاد ثبت شده
                </Badge>
                {isAccepted && (
                  <Badge variant="success">
                    <CheckCircle size={12} className="ml-1" />
                    پیشنهاد شما پذیرفته شد
                  </Badge>
                )}
              </div>

              <h1 className="mb-3 text-xl font-bold text-text">{opportunity.title}</h1>
              <p className="text-sm leading-relaxed text-text-secondary">{opportunity.description}</p>

              <div className="mt-6 grid grid-cols-1 gap-4 border-t border-border pt-6 text-xs sm:grid-cols-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                    <MapPin size={16} />
                  </div>
                  <div>
                    <div className="text-[10px] text-text-faint">موقعیت مکانی</div>
                    <div className="font-bold text-text">
                      {opportunity.provinceName || "سراسر کشور"} {opportunity.cityName && `، ${opportunity.cityName}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-success/10 text-success">
                    <DollarSign size={16} />
                  </div>
                  <div>
                    <div className="text-[10px] text-text-faint">بودجه پیشنهادی کارفرما</div>
                    <div className="font-bold text-success">
                      {formatToman(opportunity.budgetMin ?? 0)} — {formatToman(opportunity.budgetMax ?? 0)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {isAccepted && (
              <Alert tone="success" title="پیشنهاد شما پذیرفته شده است">
                مبلغ توافق: {formatToman(myOffer?.price ?? 0)} | مدت: {myOffer?.estimatedDays?.toLocaleString("fa-IR")} روز.
                <div className="mt-3">
                  <Link href="/chat">
                    <Button size="sm">
                      <MessageSquare size={13} />
                      گفتگو و هماهنگی
                    </Button>
                  </Link>
                </div>
              </Alert>
            )}
          </div>

          <div className="h-fit lg:sticky lg:top-24">
            {!myOffer && isMarketplace ? (
              <form onSubmit={handleSubmit} className="surface-card space-y-4 p-6">
                <h3 className="mb-2 text-base font-bold text-text">ثبت پیشنهاد اختصاصی</h3>
                <Input
                  label="قیمت پیشنهادی (تومان)"
                  type="number"
                  placeholder="۳۰۰,۰۰۰"
                  value={offer.price}
                  onChange={(e) => setOffer({ ...offer, price: e.target.value })}
                  dir="ltr"
                  required
                />
                <Input
                  label="زمان تخمینی انجام (روز)"
                  type="number"
                  placeholder="۱"
                  value={offer.estimatedDays}
                  onChange={(e) => setOffer({ ...offer, estimatedDays: e.target.value })}
                  dir="ltr"
                  required
                />
                <Textarea
                  label="شرح و توضیحات پیشنهاد"
                  value={offer.description}
                  onChange={(e) => setOffer({ ...offer, description: e.target.value })}
                  rows={4}
                  placeholder="توضیح دهید کار چگونه انجام می‌شود و چه ضمانتی ارائه می‌دهید..."
                  required
                />
                <Button type="submit" className="cta-shine w-full" size="lg" loading={submitting}>
                  <Send size={15} />
                  ارسال پیشنهاد به کارفرما
                </Button>
              </form>
            ) : myOffer && isPending ? (
              <div className="surface-card space-y-4 p-6 text-xs">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <h3 className="text-sm font-bold text-text">پیشنهاد فعال شما</h3>
                  <Badge variant="warning" size="sm">در انتظار بررسی</Badge>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-text-muted">مبلغ پیشنهادی:</span>
                    <span className="font-bold text-success">{formatToman(myOffer.price)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">مدت اجرا:</span>
                    <span className="text-text">{myOffer.estimatedDays?.toLocaleString("fa-IR")} روز</span>
                  </div>
                </div>
                <Button variant="danger" size="sm" className="w-full" onClick={() => setCancelTarget(true)}>
                  لغو و پس گرفتن پیشنهاد
                </Button>
              </div>
            ) : (
              <div className="surface-card space-y-3 p-6 text-center text-xs text-text-muted">
                <AlertCircle size={28} className="mx-auto text-text-faint" />
                <p>این درخواست دیگر امکان دریافت پیشنهاد ندارد.</p>
                <Link href="/specialist/opportunities" className="block">
                  <Button variant="outline" size="sm" className="w-full">بازگشت به فرصت‌ها</Button>
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={cancelTarget}
        onClose={() => setCancelTarget(false)}
        onConfirm={handleCancelOffer}
        title="لغو پیشنهاد"
        description="پیشنهاد شما از بررسی مشتری خارج می‌شود. آیا مطمئن هستید؟"
        confirmText="بله، لغو شود"
        variant="danger"
      />
    </AppPage>
  );
}
