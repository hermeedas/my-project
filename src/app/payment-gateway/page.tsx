"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { authHeaders } from "@/components/auth/session";
import { formatToman } from "@/core/utils/jalali";

type GatewayPaymentRow = {
  id: string;
  gatewayRef: string | null;
  provider?: string | null;
  amount: number;
};

function GatewayStatusPage() {
  const router = useRouter();
  const params = useSearchParams();
  const txn = params.get("txn") || "";
  const requestId = params.get("request") || "";
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const checkMockPayment = async () => {
    setProcessing(true);
    setMessage(null);
    try {
      const query = requestId ? `?requestId=${encodeURIComponent(requestId)}` : "";
      const listResponse = await fetch(`/api/payments${query}`, { headers: authHeaders() });
      const list = (await listResponse.json()) as { success?: boolean; data?: GatewayPaymentRow[] };
      const payment = list.data?.find((row) => row.gatewayRef === txn || row.id === txn);

      // This route is deliberately not a bank-card form. It is only a local
      // mock-provider confirmation screen; real gateways are handled off-site.
      if (!listResponse.ok || !list.success || !payment || payment.provider !== "mock") {
        setMessage("این صفحه درگاه بانکی نیست. برای پرداخت واقعی فقط از صفحه رسمی درگاه ارائه‌دهنده استفاده کنید.");
        return;
      }

      const response = await fetch("/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ transactionId: payment.id, gatewayRef: payment.gatewayRef ?? txn }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        setMessage(result.message || "وضعیت پرداخت هنوز از درگاه تایید نشده است.");
        return;
      }

      setSuccess(true);
      setTimeout(() => router.push(`/client/requests/${requestId}?payment=success`), 1200);
    } catch {
      setMessage("ارتباط با سرویس پرداخت برقرار نشد. وضعیت را بعداً دوباره بررسی کنید.");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#050507] text-white flex items-center justify-center p-4 font-sans">
      <section className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900/90 p-7 shadow-2xl sm:p-9">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
          {success ? <CheckCircle size={28} /> : <ShieldCheck size={28} />}
        </div>
        <h1 className="text-center text-xl font-black">{success ? "پرداخت آزمایشی تایید شد" : "تأیید وضعیت پرداخت"}</h1>
        <p className="mt-3 text-center text-sm leading-7 text-zinc-300">
          این صفحه اطلاعات کارت، CVV2 یا رمز پویا را دریافت نمی‌کند. پرداخت واقعی باید در دامنه رسمی درگاه انجام شود.
        </p>

        {message && (
          <div className="mt-5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-6 text-amber-100">
            <AlertCircle size={16} className="mt-1 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-center">
          <div className="text-xs text-zinc-400">مبلغ ثبت‌شده در سامانه</div>
          <div className="mt-1 text-xl font-black text-emerald-300">{formatToman(Number(params.get("amount") || 0))}</div>
          <div className="mt-2 break-all text-[10px] text-zinc-400" dir="ltr">شناسه: {txn || "—"}</div>
        </div>

        {!success && (
          <Button className="mt-5 w-full" onClick={checkMockPayment} loading={processing}>
            بررسی وضعیت پرداخت آزمایشی
          </Button>
        )}
        <Button variant="ghost" className="mt-2 w-full text-zinc-300" onClick={() => router.push(requestId ? `/client/requests/${requestId}` : "/client/dashboard")}>
          بازگشت به درخواست
        </Button>
      </section>
    </main>
  );
}

export default function PaymentGatewayPage() {
  return <Suspense fallback={<div className="min-h-screen bg-[#050507]" />}><GatewayStatusPage /></Suspense>;
}
