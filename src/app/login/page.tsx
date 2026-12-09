"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Phone, ArrowLeft, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { OtpInput } from "@/components/ui/OtpInput";
import { showToast } from "@/components/ui/Toast";
import { broadcastAuthChange } from "@/core/hooks/useCurrentUser";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import {
  LoginHeroPanel,
  LoginPageBackground,
} from "@/components/auth/LoginHeroPanel";

import { sanitizeRedirectUrl } from "@/core/security/redirect-url";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNextUrl = searchParams.get("next");
  const nextUrl = sanitizeRedirectUrl(rawNextUrl);
  // A staff member who authenticated on this entry is handed to their own
  // entry with `?phone=`, and the reverse hand-off (staff entry → here)
  // pre-fills the number they already proved. Never trusted for auth, only
  // for the input's initial value.
  const prefilledPhone = (searchParams.get("phone") ?? "").replace(/[\s\-()]+/g, "").slice(0, 11);

  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState(prefilledPhone);
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [phoneError, setPhoneError] = useState("");
  const [otpError, setOtpError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [timer, setTimer] = useState(0);

  useEffect(() => {
    if (timer > 0) {
      const interval = setInterval(() => {
        setTimer((t) => t - 1);
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [timer]);

  const cleanedPhone = normalizeIranianMobile(phone) ?? "";

  const handleRequestOtp = async () => {
    if (!cleanedPhone) {
      setPhoneError("شماره موبایل معتبر نیست. مثال: ۰۹۱۲۳۴۵۶۷۸۹");
      showToast("error", "شماره موبایل معتبر نیست. مثال: ۰۹۱۲۳۴۵۶۷۸۹");
      return;
    }
    setPhoneError("");

    setLoading(true);

    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          phone: cleanedPhone,
          register: false,
        }),
      });

      const data = await res.json();

      if (res.ok) {
        setStep("otp");
        setTimer(120);
        setOtpError(false);

        showToast("success", "کد تأیید ارسال شد");
      } else {
        showToast("error", data.message || "خطا در ارسال کد");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (code?: string) => {
    const finalCode = code || otp.join("");

    if (finalCode.length !== 6) {
      setOtpError(true);
      showToast("error", "کد تأیید ۶ رقمی را وارد کنید");
      return;
    }

    setLoading(true);
    setOtpError(false);

    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          phone: cleanedPhone,
          code: finalCode,
          // This screen is the PUBLIC entry: client + specialist accounts only.
          // Staff roles authenticate through their own organizational entry.
          entry: "public",
          next: nextUrl,
        }),
      });

      const data = await res.json();

      // The account authenticated, but it belongs to the staff audience. The
      // server tells us which entry owns the role; send the (already
      // phone-verified) person there instead of stranding them here.
      if (data.error === "WRONG_ENTRY") {
        showToast("error", data.message || "این حساب در این ورودی مجاز نیست");

        const target = typeof data.loginPath === "string" ? data.loginPath : null;
        if (target && target.startsWith("/") && target !== "/login") {
          const params = new URLSearchParams({ phone: cleanedPhone });
          if (nextUrl) params.set("next", nextUrl);
          router.push(`${target}?${params.toString()}` as never);
        }
        return;
      }

      if (data.error === "REGISTRATION_REQUIRED") {
        showToast("error", data.message || "ابتدا ثبت‌نام کنید");
        const registerPath = nextUrl
          ? `/register?phone=${encodeURIComponent(cleanedPhone)}&next=${encodeURIComponent(nextUrl)}`
          : `/register?phone=${encodeURIComponent(cleanedPhone)}`;
        router.push(registerPath);
        return;
      }

      if (res.ok && data.data?.user) {
        // The HttpOnly session cookie is the authoritative credential. The
        // localStorage user object is ONLY a UI mirror (session re-validates
        // server-side on every request) — it never decides the destination.
        localStorage.setItem("karixo_user", JSON.stringify(data.data.user));
        broadcastAuthChange();

        showToast("success", "خوش آمدید!");

        // The SERVER resolved where this user goes after creating the session.
        // No client-side role guessing, no localStorage-derived route, no
        // arbitrary delay.
        const destination = data.data.redirectPath as string | undefined;
        if (destination && destination.startsWith("/")) {
          router.push(destination as never);
        }
      } else {
        setOtpError(true);
        showToast("error", data.message || "کد تأیید نامعتبر است");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full min-w-0 max-w-full">
      <LoginPageBackground />

      <LoginHeroPanel />

      <div className="relative z-10 flex flex-1 items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md rounded-2xl border border-border/70 bg-bg/70 p-6 shadow-elevated backdrop-blur-md sm:p-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
          <div className="mb-10 flex justify-center lg:hidden">
            <KarixoLogo size={48} />
          </div>

          <div className="mb-8">
            <h2 className="mb-2 text-2xl font-bold">
              {step === "phone" ? "ورود به حساب" : "تأیید کد"}
            </h2>

            <p className="text-sm text-text-secondary">
              {step === "phone"
                ? "شماره موبایل خود را وارد کنید"
                : `کد ۶ رقمی ارسال شده به ${phone} را وارد کنید`}
            </p>
          </div>

          {step === "phone" ? (
            <div className="space-y-4">
              <Input
                label="شماره موبایل"
                placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (phoneError) setPhoneError("");
                }}
                icon={<Phone size={18} />}
                type="tel"
                dir="ltr"
                required
                error={phoneError}
                hint="شماره باید با ۰۹ شروع شود"
              />

              <Button className="w-full" size="lg" onClick={handleRequestOtp} loading={loading}>
                دریافت کد تأیید
                <ArrowLeft size={18} className="mr-1" />
              </Button>
            </div>
          ) : (
            <div className="space-y-6">
              <OtpInput
                value={otp}
                onChange={(next) => {
                  setOtp(next);
                  setOtpError(false);
                }}
                onComplete={(code) => handleVerifyOtp(code)}
                disabled={loading}
                error={otpError}
              />
              {otpError && (
                <p className="text-center text-xs text-danger" role="alert">
                  کد وارد شده نامعتبر است
                </p>
              )}

              <Button
                className="w-full"
                size="lg"
                onClick={() => handleVerifyOtp()}
                loading={loading}
                disabled={otp.some((d) => !d)}
              >
                تأیید و ورود
                <KeyRound size={18} className="mr-1" />
              </Button>

              <div className="text-center">
                {timer > 0 ? (
                  <p className="num-tabular text-sm text-text-muted">
                    ارسال مجدد کد تا{" "}
                    {Math.floor(timer / 60).toLocaleString("fa-IR")}:
                    {(timer % 60).toLocaleString("fa-IR", {
                      minimumIntegerDigits: 2,
                    })}
                  </p>
                ) : (
                  <button onClick={handleRequestOtp} className="text-sm text-accent-bright hover:underline">
                    ارسال مجدد کد
                  </button>
                )}
              </div>

              <button
                onClick={() => {
                  setStep("phone");
                  setOtp(["", "", "", "", "", ""]);
                  setOtpError(false);
                }}
                className="w-full text-sm text-text-secondary transition-colors hover:text-text"
              >
                اصلاح شماره موبایل
              </button>
            </div>
          )}

          <div className="mt-8 border-t border-border pt-8 text-center">
            <p className="text-sm text-text-muted">
              حساب کاربری ندارید؟{" "}
              <Link
                href={nextUrl ? `/register?next=${encodeURIComponent(nextUrl)}` : "/register"}
                className="font-medium text-accent-bright hover:underline"
              >
                ثبت‌نام کنید
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <LoginForm />
    </Suspense>
  );
}
