"use client";

import { useEffect, useState, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  MapPin,
  Clock,
  FileText,
  AlertCircle,
  Send,
  CheckCircle,
  Briefcase,
  Calendar,
  ShieldCheck,
  DollarSign,
} from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { authHeaders } from "@/components/auth/session";
import { formatRelativeTime, formatJalaliDate, formatToman } from "@/core/utils/jalali";

interface PublicRequest {
  id: string;
  title: string;
  description: string;
  categoryId: string;
  categoryName: string | null;
  provinceName: string | null;
  cityName: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  isUrgent: boolean;
  offerCount: number;
  status: string;
  createdAt: string;
  preferredDate: string | null;
}

function formatBudget(min: number | null, max: number | null): string {
  if (min == null && max == null) return "توافقی";
  if (min != null && max != null && min === max) return `${min.toLocaleString("fa-IR")} تومان`;
  return `${(min ?? 0).toLocaleString("fa-IR")} - ${(max ?? 0).toLocaleString("fa-IR")} تومان`;
}

export default function PublicRequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { user, isAuthenticated } = useCurrentUser();

  const [request, setRequest] = useState<PublicRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Offer form state (specialist flow)
  const [offerOpen, setOfferOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [days, setDays] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch(`/api/explore/requests/${id}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setRequest(d.data);
        else setNotFound(true);
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [id]);

  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    if (!isAuthenticated || user?.role !== "client") return;
    fetch(`/api/requests/${id}`, { headers: authHeaders() })
      .then((r) => r.ok)
      .then(setIsOwner)
      .catch(() => setIsOwner(false));
  }, [id, isAuthenticated, user?.role]);

  const canOffer =
    isAuthenticated && user?.role === "specialist" && request?.status === "waiting_for_offers";

  const submitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!price || !description) {
      showToast("error", "قیمت و توضیحات پیشنهاد الزامی هستند");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/offers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          requestId: id,
          price: Number(price),
          estimatedDays: Number(days) || 1,
          description,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "پیشنهاد شما با موفقیت ثبت شد");
        setTimeout(() => router.push("/specialist/offers"), 900);
      } else {
        showToast("error", data.message || "خطا در ثبت پیشنهاد");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[#050507] text-white">
        <Navbar />
        <div className="flex-1 flex items-center justify-center text-zinc-400 text-xs">در حال بارگذاری اطلاعات پروژه...</div>
        <Footer />
      </div>
    );
  }

  if (notFound || !request) {
    return (
      <div className="min-h-screen flex flex-col bg-[#050507] text-white">
        <Navbar />
        <div className="flex-1 flex items-center justify-center flex-col gap-4">
          <AlertCircle size={48} className="text-zinc-600" aria-hidden="true" />
          <p className="text-zinc-400">درخواست مورد نظر یافت نشد یا در بازار فعال نیست</p>
          <Link href="/explore">
            <Button variant="outline" className="border-zinc-800">بازگشت به بازار</Button>
          </Link>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#050507] text-white font-sans">
      <ToastContainer />
      <Navbar />

      <main className="flex-1 max-w-5xl mx-auto px-4 sm:px-6 py-8 w-full">
        <Link href="/explore" className="inline-flex items-center gap-2 text-xs text-zinc-400 hover:text-white mb-6 transition-colors">
          <ArrowRight size={16} aria-hidden="true" />
          <span>بازگشت به کاوش بازار</span>
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          {/* Main column */}
          <div className="space-y-6">
            {/* Header */}
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
              <div className="flex items-center gap-2 flex-wrap mb-3 text-xs">
                {request.categoryName && <Badge variant="info" size="sm">{request.categoryName}</Badge>}
                {request.isUrgent && <Badge variant="danger" size="sm">فوری</Badge>}
                <Badge variant={request.status === "offers_received" ? "success" : "warning"} size="sm">
                  {request.status === "offers_received" ? "دریافت پیشنهاد" : "در انتظار پیشنهاد"}
                </Badge>
              </div>

              <h1 className="text-2xl sm:text-3xl font-black text-white mb-4 leading-tight">{request.title}</h1>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-zinc-800/80 text-xs text-zinc-400">
                <div className="flex items-center gap-1.5">
                  <MapPin size={14} className="text-blue-400 shrink-0" />
                  <span>{request.cityName ?? request.provinceName ?? "سراسر کشور"}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Clock size={14} className="text-amber-400 shrink-0" />
                  <span>{formatRelativeTime(request.createdAt)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <FileText size={14} className="text-cyan-400 shrink-0" />
                  <span>{request.offerCount.toLocaleString("fa-IR")} پیشنهاد</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Calendar size={14} className="text-emerald-400 shrink-0" />
                  <span>{request.preferredDate ? formatJalaliDate(request.preferredDate) : "زمان توافقی"}</span>
                </div>
              </div>
            </div>

            {/* Description */}
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-3">
              <h2 className="font-bold text-sm text-white">شرح و جزئیات درخواست</h2>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
                {request.description}
              </p>
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {/* Budget */}
            <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
              <div className="text-[11px] text-zinc-500 mb-1 font-medium">بازه بودجه پروژه</div>
              <div className="text-xl font-black text-emerald-400">{formatBudget(request.budgetMin, request.budgetMax)}</div>
              <div className="mt-3 pt-3 border-t border-zinc-800/80 flex items-center gap-1.5 text-[11px] text-zinc-400">
                <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
                <span>پرداخت و تسویه قابل پیگیری در کاریکسو</span>
              </div>
            </div>

            {/* Specialist Offer Action */}
            {canOffer && (
              <div className="bg-blue-950/20 border border-blue-500/30 rounded-3xl p-6">
                {!offerOpen ? (
                  <>
                    <h3 className="font-bold text-sm text-white mb-1">متخصص این حوزه هستید؟</h3>
                    <p className="text-xs text-zinc-400 mb-4 leading-relaxed">پیشنهاد قیمت و زمان‌بندی خود را برای کارفرما بفرستید</p>
                    <Button className="w-full cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl py-3 text-xs" onClick={() => setOfferOpen(true)}>
                      <Send size={15} className="ml-1.5" />
                      ارسال پیشنهاد به کارفرما
                    </Button>
                  </>
                ) : (
                  <form onSubmit={submitOffer} className="space-y-3">
                    <h3 className="font-bold text-sm text-white">ثبت پیشنهاد اختصاصی</h3>
                    <Input
                      label="قیمت پیشنهادی (تومان)"
                      type="number"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      dir="ltr"
                      required
                      className="bg-zinc-950 text-xs"
                    />
                    <Input
                      label="زمان انجام (روز)"
                      type="number"
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                      dir="ltr"
                      className="bg-zinc-950 text-xs"
                    />
                    <Textarea
                      label="توضیحات و ضمانت کار"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={3}
                      required
                      className="bg-zinc-950 text-xs"
                    />
                    <Button type="submit" className="w-full bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl" loading={submitting}>
                      تایید و ارسال پیشنهاد
                    </Button>
                    <button
                      type="button"
                      onClick={() => setOfferOpen(false)}
                      className="w-full text-xs text-zinc-500 hover:text-zinc-300 cursor-pointer pt-1"
                    >
                      انصراف
                    </button>
                  </form>
                )}
              </div>
            )}

            {!isAuthenticated && (
              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 text-center">
                <p className="text-xs text-zinc-400 mb-4">برای ارسال پیشنهاد روی این پروژه وارد حساب متخصص شوید</p>
                <Link href={`/login?next=/requests/${request.id}`} className="block">
                  <Button variant="outline" className="w-full rounded-2xl border-zinc-800 text-xs text-zinc-300">ورود متخصصین</Button>
                </Link>
              </div>
            )}

            {isOwner && (
              <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-3xl p-6">
                <div className="flex items-center gap-2 font-bold text-sm text-white mb-2">
                  <CheckCircle size={16} className="text-emerald-400 shrink-0" />
                  این سفارش متعلق به شماست
                </div>
                <p className="text-xs text-zinc-400 mb-4">
                  تاکنون {request.offerCount.toLocaleString("fa-IR")} پیشنهاد از متخصصین دریافت کرده‌اید
                </p>
                <Link href={`/client/requests/${request.id}`} className="block">
                  <Button className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl text-xs">
                    <Briefcase size={15} className="ml-1.5" />
                    مشاهده و مقایسه آفرها
                  </Button>
                </Link>
              </div>
            )}

            {/* Similar category link */}
            <Link
              href={`/explore?category=${request.categoryId}`}
              className="block bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 hover:border-blue-500/40 transition-all text-xs text-zinc-400 hover:text-white"
            >
              مشاهده سایر پروژه‌ها در دسته {request.categoryName ?? "این دسته"} ←
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
