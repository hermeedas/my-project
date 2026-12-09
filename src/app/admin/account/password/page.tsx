"use client";

// ─── CHANGE YOUR OWN STAFF PASSWORD ────────────────────────────────────────
// Reachable by every organizational role (the /admin layout already allows all
// five) and the destination of the forced-change redirect that follows a
// super-admin-issued temporary password.
//
// The current password is required — a stolen session alone cannot take the
// account over — and the server revokes every other session on success.

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { checkPassword } from "@/core/auth/staff-credentials";

const SCORE_LABEL = ["بسیار ضعیف", "ضعیف", "متوسط", "قوی", "بسیار قوی"];
const SCORE_TONE = ["bg-red-500", "bg-red-500", "bg-amber-500", "bg-lime-500", "bg-emerald-500"];

export default function ChangeStaffPasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const policy = useMemo(() => checkPassword(newPassword), [newPassword]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");

    if (!currentPassword) {
      setError("رمز عبور فعلی را وارد کنید");
      return;
    }
    if (!policy.ok) {
      setError(policy.errors[0] || "رمز عبور جدید به‌اندازه کافی قوی نیست");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("تکرار رمز عبور با رمز جدید یکسان نیست");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/staff/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        showToast("success", data.message || "رمز عبور تغییر کرد");
        const destination =
          typeof data.data?.redirectPath === "string" ? data.data.redirectPath : "/admin/dashboard";
        router.push(destination as never);
        return;
      }
      setError(data.message || "تغییر رمز عبور انجام نشد");
      showToast("error", data.message || "تغییر رمز عبور انجام نشد");
    } catch {
      setError("خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />

      <header className="border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-3">
          <Link
            href="/admin/dashboard"
            className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
          >
            <ArrowRight size={16} />
            <span>بازگشت</span>
          </Link>
          <span className="text-zinc-700">|</span>
          <h1 className="font-bold text-sm">تغییر رمز عبور سازمانی</h1>
        </div>
      </header>

      <main className="max-w-3xl mx-auto w-full px-4 sm:px-6 py-10">
        <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900/60 p-6 sm:p-8">
          <div className="mb-6 flex items-start gap-2 rounded-2xl border border-blue-500/20 bg-blue-500/5 p-3 text-[11px] leading-relaxed text-blue-200/80">
            <ShieldCheck size={14} className="mt-0.5 shrink-0" />
            <span>
              رمز عبور شما فقط به‌صورت هش‌شده (scrypt) نگهداری می‌شود و هیچ‌کس — حتی مدیر
              ارشد — نمی‌تواند آن را ببیند. با تغییر رمز، تمام دستگاه‌های دیگر از حساب خارج
              می‌شوند.
            </span>
          </div>

          <form onSubmit={submit} className="space-y-4" noValidate>
            <Input
              label="رمز عبور فعلی"
              dir="ltr"
              type={show ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
              disabled={loading}
              className="bg-zinc-950 font-mono"
              icon={<Lock size={16} />}
              leftIcon={
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="rounded p-1 text-zinc-400 hover:text-white"
                  tabIndex={-1}
                  aria-label={show ? "پنهان کردن رمز" : "نمایش رمز"}
                >
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              }
            />

            <Input
              label="رمز عبور جدید"
              dir="ltr"
              type={show ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
              disabled={loading}
              className="bg-zinc-950 font-mono"
              icon={<KeyRound size={16} />}
              error={newPassword && !policy.ok ? policy.errors[0] : undefined}
              hint="حداقل ۱۲ کاراکتر، شامل سه نوع از چهار نوع (کوچک، بزرگ، عدد، نماد)"
            />

            {newPassword && (
              <div className="space-y-1">
                <div className="flex gap-1">
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      className={`h-1 flex-1 rounded-full ${
                        i < policy.score ? SCORE_TONE[policy.score] : "bg-zinc-800"
                      }`}
                    />
                  ))}
                </div>
                <p className="text-[10px] text-zinc-500">{SCORE_LABEL[policy.score]}</p>
              </div>
            )}

            <Input
              label="تکرار رمز عبور جدید"
              dir="ltr"
              type={show ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
              disabled={loading}
              className="bg-zinc-950 font-mono"
              error={confirmPassword && confirmPassword !== newPassword ? "تکرار رمز مطابقت ندارد" : undefined}
            />

            {error && (
              <p className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full bg-blue-600 hover:bg-blue-500 rounded-xl font-bold" size="lg" loading={loading}>
              ذخیره رمز جدید و خروج سایر دستگاه‌ها
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
