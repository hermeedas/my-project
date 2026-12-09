"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Phone, User, Briefcase, ArrowLeft, ShieldCheck, Check, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { OtpInput } from "@/components/ui/OtpInput";
import { showToast } from "@/components/ui/Toast";
import { broadcastAuthChange } from "@/core/hooks/useCurrentUser";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import { LoginHeroPanel, LoginPageBackground } from "@/components/auth/LoginHeroPanel";
import { CURRENT_TERMS_VERSION, TERMS_ROUTE } from "@/core/legal/terms";
import { sanitizeRedirectUrl } from "@/core/security/redirect-url";
import { normalizeIranianMobile } from "@/services/otp/otp-phone";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const defaultRole = (searchParams.get("role") as "client" | "specialist") || "client";
  const prefillPhone = searchParams.get("phone") || "";
  const rawNext = searchParams.get("next");
  const nextUrl = sanitizeRedirectUrl(rawNext);

  const [role, setRole] = useState<"client" | "specialist">(defaultRole);
  const [step, setStep] = useState<"info" | "otp">("info");
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: prefillPhone,
  });
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [otpError, setOtpError] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ firstName?: string; lastName?: string; phone?: string }>({});
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [timer, setTimer] = useState(0);

  useEffect(() => {
    if (timer <= 0) return;
    const interval = setInterval(() => setTimer((t) => t - 1), 1000);
    return () => clearInterval(interval);
  }, [timer]);

  const validateTerms = (): boolean => {
    if (!acceptedTerms) {
      setTermsError("برای ادامه باید شرایط و ضوابط را بپذیرید");
      showToast("error", "پذیرش شرایط و ضوابط الزامی است");
      return false;
    }
    setTermsError(null);
    return true;
  };

  const handleRegister = async () => {
    const nextErrors: typeof fieldErrors = {};
    if (!form.firstName.trim()) nextErrors.firstName = "نام الزامی است";
    if (!form.lastName.trim()) nextErrors.lastName = "نام خانوادگی الزامی است";
    const cleaned = normalizeIranianMobile(form.phone);
    if (!cleaned) nextErrors.phone = "شماره موبایل معتبر نیست";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      showToast("error", "لطفا اطلاعات را کامل و صحیح وارد کنید");
      return;
    }
    if (!validateTerms()) return;

    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleaned, register: true }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", "کد تایید ارسال شد");
        setStep("otp");
        setTimer(120);
      } else {
        showToast("error", data.message || "خطا");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (code?: string) => {
    const finalCode = code || otp.join("");
    if (finalCode.length !== 6) {
      setOtpError(true);
      showToast("error", "کد ۶ رقمی را وارد کنید");
      return;
    }
    if (!validateTerms()) return;

    setLoading(true);
    setOtpError(false);
    try {
      const cleaned = normalizeIranianMobile(form.phone);
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: cleaned,
          code: finalCode,
          register: true,
          firstName: form.firstName,
          lastName: form.lastName,
          role,
          acceptedTerms: true,
          termsVersion: CURRENT_TERMS_VERSION,
          // Preserve the deep link the guest originally tried to reach. The
          // server only honours it when the new role is allowed on that path.
          next: nextUrl,
        }),
      });
      const data = await res.json();
      if (res.ok && data.data?.user) {
        // UI-only mirror. The session cookie + server-side redirectPath are
        // authoritative.
        localStorage.setItem(
          "karixo_user",
          JSON.stringify({ ...data.data.user, firstName: form.firstName, lastName: form.lastName, role })
        );
        broadcastAuthChange();
        showToast("success", "ثبت‌نام با موفقیت انجام شد. خوش آمدید!");
        // The server sets the destination AFTER the session exists. No
        // setTimeout, no client role guess, no localStorage-driven navigation.
        const destination = data.data.redirectPath as string | undefined;
        if (destination && destination.startsWith("/")) {
          router.push(destination as never);
        }
      } else {
        if (data.error === "TERMS_NOT_ACCEPTED" || data.error === "TERMS_VERSION_MISMATCH") {
          setTermsError(data.message);
        }
        setOtpError(true);
        showToast("error", data.message || "کد تایید نامعتبر است");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="flex min-h-screen"
      style={{
        background: "linear-gradient(180deg, #080d1c 0%, #0a1226 100%)",
      }}
    >
      <LoginPageBackground />
      <LoginHeroPanel
        title="شروع همکاری با کاریکسو"
        subtitle="حساب کاربری خود را ایجاد کنید و به شبکه خدمات حرفه‌ای کاریکسو بپیوندید."
        tagline={null}
      />

      <div className="relative z-10 flex flex-1 items-center justify-center overflow-y-auto p-6 sm:p-12">
        <div className="w-full max-w-md rounded-2xl border border-white/8 bg-[#080d1c]/70 p-6 shadow-elevated backdrop-blur-md sm:p-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
          <div className="mb-8 flex justify-center lg:hidden">
            <KarixoLogo size={48} />
          </div>

          <div className="mb-8">
            <h2 className="mb-2 text-2xl font-bold">
              {step === "info" ? "ایجاد حساب کاربری" : "تایید شماره موبایل"}
            </h2>
            <p className="text-sm text-text-secondary">
              {step === "info" ? "نوع حساب و اطلاعات خود را وارد کنید" : `کد ۶ رقمی ارسال شده به ${form.phone}`}
            </p>
          </div>

          {step === "info" ? (
            <div className="space-y-5">
              <div className="mb-8">
                <span id="account-type-label" className="mb-3 block text-sm font-medium text-text-secondary">
                  نوع حساب
                </span>
                <div className="grid grid-cols-2 gap-3" role="group" aria-labelledby="account-type-label">
                  {(
                    [
                      { key: "client" as const, icon: User, title: "مشتری", desc: "دریافت خدمات" },
                      { key: "specialist" as const, icon: Briefcase, title: "متخصص", desc: "ارائه خدمات" },
                    ]
                  ).map((option) => {
                    const OptionIcon = option.icon;
                    const selected = role === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setRole(option.key)}
                        className={`group relative min-h-[132px] rounded-2xl border-2 p-6 text-right
                          outline-none transition-all duration-200 ease-out
                          focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2
                          focus-visible:ring-offset-[#0a1226] active:scale-[0.985] ${
                            selected
                              ? "border-accent bg-accent/12 shadow-lg shadow-accent/10"
                              : "border-border bg-white/[0.02] hover:border-border-light hover:bg-white/[0.04]"
                          }`}
                      >
                        <span
                          className={`absolute top-4 left-4 flex h-5 w-5 items-center justify-center rounded-full
                            transition-all duration-200 ${
                              selected ? "scale-100 bg-accent opacity-100" : "scale-75 bg-transparent opacity-0"
                            }`}
                        >
                          <Check size={12} className="text-white" />
                        </span>

                        <OptionIcon
                          size={30}
                          className={`transition-colors duration-200 ${
                            selected ? "text-accent" : "text-text-muted group-hover:text-text-secondary"
                          }`}
                        />
                        <div className="mt-3 text-base font-bold">{option.title}</div>
                        <div className="mt-1 text-xs text-text-muted">{option.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="نام"
                  placeholder="علی"
                  value={form.firstName}
                  onChange={(e) => {
                    setForm({ ...form, firstName: e.target.value });
                    setFieldErrors((prev) => ({ ...prev, firstName: undefined }));
                  }}
                  required
                  error={fieldErrors.firstName}
                />
                <Input
                  label="نام خانوادگی"
                  placeholder="محمدی"
                  value={form.lastName}
                  onChange={(e) => {
                    setForm({ ...form, lastName: e.target.value });
                    setFieldErrors((prev) => ({ ...prev, lastName: undefined }));
                  }}
                  required
                  error={fieldErrors.lastName}
                />
              </div>

              <Input
                label="شماره موبایل"
                placeholder="09123456789"
                type="tel"
                dir="ltr"
                value={form.phone}
                onChange={(e) => {
                  setForm({ ...form, phone: e.target.value });
                  setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                }}
                icon={<Phone size={18} />}
                required
                error={fieldErrors.phone}
                hint="کد تایید به این شماره پیامک می‌شود"
              />

              <div className="pt-2">
                <div
                  className={`group relative flex items-start gap-3 rounded-2xl border p-4 transition-all
                    ${termsError ? "border-danger/50 bg-danger/5" : "border-border bg-white/[0.02] hover:bg-white/[0.04]"}
                  `}
                >
                  <div className="relative flex items-center justify-center pt-0.5">
                    <input
                      id="accept-terms"
                      type="checkbox"
                      aria-label="پذیرش قوانین و شرایط استفاده"
                      checked={acceptedTerms}
                      onChange={(e) => {
                        setAcceptedTerms(e.target.checked);
                        if (e.target.checked) setTermsError(null);
                      }}
                      aria-describedby={termsError ? "terms-error" : "terms-description"}
                      aria-invalid={!!termsError}
                      className="peer h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-md border-2 border-border bg-bg
                        transition-all checked:border-accent checked:bg-accent
                        focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2
                        focus-visible:ring-offset-[#0a1226] focus-visible:outline-none"
                    />
                    <Check
                      size={14}
                      className="pointer-events-none absolute text-white opacity-0 transition-opacity peer-checked:opacity-100"
                      aria-hidden="true"
                    />
                  </div>
                  {/* Associated with the checkbox above via htmlFor; the rule
                      only recognises nested controls. */}
                  {/* eslint-disable-next-line jsx-a11y/label-has-associated-control */}
                  <label htmlFor="accept-terms" className="flex-1 cursor-pointer text-sm leading-relaxed">
                    <span id="terms-description" className="text-text-secondary">
                      <Link
                        href={TERMS_ROUTE}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-accent underline-offset-4 outline-none hover:underline focus-visible:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        شرایط و ضوابط KARIXO
                      </Link>
                      <span className="mr-1">را مطالعه کرده‌ام و می‌پذیرم.</span>
                    </span>
                  </label>
                </div>
                {termsError && (
                  <p
                    id="terms-error"
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs text-danger animate-fade-in"
                  >
                    <AlertCircle size={14} aria-hidden="true" />
                    {termsError}
                  </p>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-text-faint">
                  با ثبت‌نام، نسخه {CURRENT_TERMS_VERSION} شرایط و ضوابط را می‌پذیرید. این پذیرش در حساب شما ذخیره می‌شود.
                </p>
              </div>

              <Button
                className="mt-2 w-full py-[1.125rem] shadow-lg shadow-accent/20 transition-all
                  duration-200 ease-out hover:shadow-xl hover:shadow-accent/25 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                size="lg"
                loading={loading}
                onClick={handleRegister}
                disabled={!acceptedTerms}
                aria-describedby={termsError ? "terms-error" : undefined}
              >
                دریافت کد تایید
                <ArrowLeft size={18} className="mr-1" />
              </Button>
            </div>
          ) : (
            <div className="space-y-5">
              <OtpInput
                value={otp}
                onChange={(next) => {
                  setOtp(next);
                  setOtpError(false);
                }}
                onComplete={(code) => handleVerify(code)}
                disabled={loading}
                error={otpError}
              />
              {otpError && (
                <p className="text-center text-xs text-danger" role="alert">
                  کد وارد شده نامعتبر است
                </p>
              )}

              <div className="flex items-start gap-2 rounded-xl border border-border bg-surface p-3">
                <input
                  id="accept-terms-otp"
                  type="checkbox"
                  aria-label="پذیرش قوانین و شرایط استفاده"
                  checked={acceptedTerms}
                  onChange={(e) => {
                    setAcceptedTerms(e.target.checked);
                    if (e.target.checked) setTermsError(null);
                  }}
                  className="mt-0.5 h-4 w-4 cursor-pointer rounded border-2 border-border bg-bg checked:border-accent checked:bg-accent"
                />
                <label htmlFor="accept-terms-otp" className="cursor-pointer text-xs leading-relaxed text-text-secondary">
                  تایید می‌کنم
                  <Link href={TERMS_ROUTE} target="_blank" className="mx-1 font-semibold text-accent hover:underline">
                    شرایط و ضوابط
                  </Link>
                  را پذیرفته‌ام (نسخه {CURRENT_TERMS_VERSION})
                </label>
              </div>
              {termsError && (
                <p role="alert" className="flex items-center gap-1 text-xs text-danger">
                  <AlertCircle size={12} />
                  {termsError}
                </p>
              )}

              <Button
                className="w-full py-[1.125rem] shadow-lg shadow-accent/20 transition-all
                  duration-200 ease-out hover:shadow-xl hover:shadow-accent/25 active:scale-[0.99] disabled:opacity-50"
                size="lg"
                loading={loading}
                onClick={() => handleVerify()}
                disabled={!acceptedTerms}
              >
                <ShieldCheck size={18} />
                تایید و ثبت‌نام
              </Button>

              <div className="text-center">
                {timer > 0 ? (
                  <p className="num-tabular text-sm text-text-muted">
                    ارسال مجدد تا {Math.floor(timer / 60).toLocaleString("fa-IR")}:
                    {(timer % 60).toLocaleString("fa-IR", { minimumIntegerDigits: 2 })}
                  </p>
                ) : (
                  <button onClick={handleRegister} className="text-sm text-accent hover:underline">
                    ارسال مجدد کد
                  </button>
                )}
              </div>

              <button
                onClick={() => {
                  setStep("info");
                  setOtp(["", "", "", "", "", ""]);
                  setOtpError(false);
                }}
                className="w-full text-sm text-text-secondary transition-colors hover:text-text"
              >
                اصلاح اطلاعات
              </button>
            </div>
          )}

          <div className="mt-10 border-t border-white/[0.07] pt-6">
            <p className="flex items-center justify-center gap-1.5 text-sm text-text-muted">
              <span>حساب کاربری دارید؟</span>
              <Link
                href="/login"
                className="rounded font-semibold text-[#60a5fa] underline-offset-4 transition-colors
                  hover:text-[#93c5fd] hover:underline focus-visible:underline"
              >
                وارد شوید
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-bg" />}>
      <RegisterForm />
    </Suspense>
  );
}
