"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, CreditCard, Lock, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { EnamadSeal } from "@/components/layout/EnamadSeal";
import { showToast } from "@/components/ui/Toast";
import { paymentService } from "@/core/services/paymentService";
import { playClickTick, playEscrowTick } from "@/core/sound/soundEngine";
import { formatToman } from "@/core/utils/jalali";
import { usePaymentQuoteQuery } from "@/core/hooks/queries/payments";

function PaymentFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestId = searchParams.get("request") || "";

  const [step, setStep] = useState<"review" | "gateway" | "success">("review");
  const [processing, setProcessing] = useState(false);
  const [transactionId, setTransactionId] = useState<string>("");
  // P6: the quote is TanStack server state (read-only, 30 s cache). The only
  // local override is the authoritative payable amount returned by the server
  // when the transaction is created (payment creation stays on paymentService).
  const [overrideTotal, setOverrideTotal] = useState<number | null>(null);

  const quoteQuery = usePaymentQuoteQuery(requestId || null);
  const quote = quoteQuery.data ?? null;

  const amount = quote?.serviceAmount ?? 0;
  const commission = quote?.platformFee ?? 0;
  const specialistShare = quote?.specialistNet ?? 0;
  const totalPayable = overrideTotal ?? quote?.totalPayable ?? amount;

  const handlePay = async () => {
    setProcessing(true);
    playClickTick();
    try {
      const result = await paymentService.createPrePayment(requestId);
      if (result.success && result.transaction && result.gatewayUrl) {
        setTransactionId(result.transaction.id);
        if (result.transaction.amount) {
          setOverrideTotal(Number(result.transaction.amount));
        }
        setStep("gateway");
        playEscrowTick();
        showToast("info", "در حال انتقال به درگاه پرداخت شاپرک...");
        const gatewayUrl = new URL(result.gatewayUrl, window.location.origin);
        // Real gateways must receive a full external navigation. Never strip
        // the hostname and accidentally render a local card-collection page.
        if (gatewayUrl.origin !== window.location.origin) {
          window.location.assign(gatewayUrl.toString());
          return;
        }
        if (requestId) gatewayUrl.searchParams.set("request", requestId);
        setTimeout(() => router.push(`${gatewayUrl.pathname}${gatewayUrl.search}` as never), 900);
      } else {
        showToast("error", result.message || "خطا در ایجاد پرداخت");
      }
    } catch {
      showToast("error", "خطا در ارتباط با درگاه پرداخت");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <AppPage maxWidth="3xl">
      <div className="space-y-6">
        <PageHeader
          backHref={`/client/requests/${requestId}`}
          backLabel="بازگشت به درخواست"
          title="پرداخت محافظت‌شده"
          description="مبالغ توسط سرور از قرارداد محاسبه شده‌اند."
        />

        {step === "review" && (
          <>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {["بررسی فاکتور", "پرداخت درگاه", "پیگیری معامله"].map((label, i) => (
                <div key={label} className="flex items-center gap-2">
                  <div className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${i === 0 ? "bg-accent text-white" : "bg-surface-hover text-text-muted"}`}>
                    {(i + 1).toLocaleString("fa-IR")}
                  </div>
                  <span className={`text-xs font-medium ${i === 0 ? "text-text" : "text-text-muted"}`}>{label}</span>
                  {i < 2 && <span className="mx-1 h-0.5 w-6 bg-border" />}
                </div>
              ))}
            </div>

            <div className="surface-card p-6 sm:p-8">
              <div className="mb-6 flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-success/20 bg-success/10 text-success">
                  <ShieldCheck size={24} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-text">پیش‌فاکتور شفاف پرداخت</h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    مبالغ توسط سرور از قرارداد محاسبه شده‌اند. کاریکسو کیف پول بانکی شما نیست.
                  </p>
                </div>
              </div>

              <div className="space-y-3 border-t border-border pt-4 text-sm">
                <div className="flex items-center justify-between text-text-secondary">
                  <span>مبلغ خدمت:</span>
                  <span className="num-tabular font-bold text-text">{formatToman(amount)}</span>
                </div>
                <div className="flex items-center justify-between text-text-muted">
                  <span>کارمزد KARIXO (از سهم متخصص):</span>
                  <span className="num-tabular">{formatToman(commission)}</span>
                </div>
                {(quote?.customerFee ?? 0) > 0 && (
                  <div className="flex items-center justify-between text-text-muted">
                    <span>کارمزد مشتری:</span>
                    <span className="num-tabular">{formatToman(quote?.customerFee ?? 0)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-text-muted">
                  <span>مبلغ خالص متخصص:</span>
                  <span className="num-tabular">{formatToman(specialistShare)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-3">
                  <span className="font-bold text-text">مبلغ قابل پرداخت:</span>
                  <span className="num-tabular text-xl font-black text-success">{formatToman(totalPayable)}</span>
                </div>
                <p className="text-[11px] text-text-faint">واحد پول: {quote?.currency === "IRR" ? "ریال" : "تومان"}</p>
              </div>
            </div>

            <Alert tone="info" title="پرداخت محافظت‌شده کاریکسو">
              <ul className="space-y-1.5">
                <li>کاریکسو بانک یا کیف پول بانکی نیست؛ پرداخت از درگاه معتبر ثبت می‌شود</li>
                <li>کارمزد و مبلغ خالص در قرارداد قفل می‌شوند و بعداً عوض نمی‌شوند</li>
                <li>بازگشت وجه و اختلاف طبق سیاست قرارداد بررسی می‌شود</li>
                <li>اطلاعات تماس فقط وقتی آزاد می‌شود که سیاست قرارداد اجازه دهد</li>
              </ul>
              {quote && (
                <p className="mt-3 text-[11px] text-text-faint leading-relaxed">
                  {quote.refundPolicySummary} {quote.disputePolicySummary}
                </p>
              )}
            </Alert>

            {/* The seal belongs where money changes hands: eNamad is the
                credential an Iranian payer looks for right before entering a
                gateway, not only in the footer. */}
            <EnamadSeal size="sm" className="rounded-2xl border border-border bg-surface px-3 py-2" />

            <Button size="lg" className="cta-shine w-full" onClick={handlePay} loading={processing}>
              <CreditCard size={18} />
              ورود به درگاه پرداخت معتبر ({formatToman(totalPayable)})
            </Button>
          </>
        )}

        {step === "gateway" && (
          <div className="surface-card p-10 text-center">
            <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full border border-accent/20 bg-accent/10 text-accent">
              <CreditCard size={36} />
            </div>
            <h2 className="mb-2 text-xl font-bold text-text">در حال اتصال به درگاه پرداخت شاپرک</h2>
            <p className="mb-6 text-sm text-text-muted">لطفا شکیبا باشید... تراکنش در حال ارسال به بستر امن بانکی است</p>
            <div className="flex items-center justify-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-accent animate-pulse" />
              <span className="h-2.5 w-2.5 rounded-full bg-accent animate-pulse" style={{ animationDelay: "0.2s" }} />
              <span className="h-2.5 w-2.5 rounded-full bg-accent animate-pulse" style={{ animationDelay: "0.4s" }} />
            </div>
            <p className="mt-8 text-xs text-text-muted" dir="ltr">شناسه تراکنش: {transactionId}</p>
          </div>
        )}

        {step === "success" && (
          <div className="surface-card p-10 text-center">
            <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full border border-success/20 bg-success/10 text-success">
              <CheckCircle size={40} />
            </div>
            <h2 className="mb-2 text-2xl font-black text-text">پرداخت با موفقیت انجام شد</h2>
            <p className="mb-6 text-sm text-text-secondary">
              مبلغ {formatToman(totalPayable)} با موفقیت ثبت شد.
            </p>
            <div className="mb-6 flex items-center justify-center gap-2 rounded-2xl border border-success/20 bg-success/10 p-4 text-xs text-success">
              <ShieldCheck size={16} />
              <span>پرداخت ثبت شد. دسترسی تماس طبق سیاست قرارداد این خدمت تعیین می‌شود.</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Link href={`/client/requests/${requestId}`}>
                <Button variant="secondary" className="w-full">مشاهده سفارش</Button>
              </Link>
              <Link href="/client/dashboard">
                <Button className="w-full">میز کار کارفرما</Button>
              </Link>
            </div>
          </div>
        )}
      </div>
    </AppPage>
  );
}

export default function PaymentPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <PaymentFlow />
    </Suspense>
  );
}
