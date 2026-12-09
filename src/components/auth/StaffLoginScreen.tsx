"use client";

// ─── KARIXO ORGANIZATIONAL LOGIN SCREEN ────────────────────────────────────
// One component, one visual language, five organizational entries:
//
//   /admin/login            (all staff roles)
//   /super-admin/login      (super_admin)
//   /moderator/login        (moderator, admin, super_admin)
//   /finance/login          (financial_manager, admin, super_admin)
//   /support/desk/login     (support_agent, admin, super_admin)
//
// CREDENTIAL: username + password (plus a TOTP code when the account has an
// authenticator enrolled). Phone + SMS code is NOT accepted here — the server
// refuses it — and a password is never accepted on the public /login screen.
// The two audiences therefore cannot authenticate through each other's entry.
//
// Everything security-relevant is decided by the server:
//   • `entry` is sent with every request and the server rejects a role this
//     entry does not list (`WRONG_ENTRY`) — only AFTER the password is proven;
//   • failures are indistinguishable (`INVALID_CREDENTIALS`) whether the
//     username exists, the password is wrong or the account is locked;
//   • the destination is the server's `redirectPath`, never a client guess;
//   • the session cookie is HttpOnly and is regenerated on every login.
//
// This file only renders the form and shows the server's answer.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldCheck, User } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { showToast } from "@/components/ui/Toast";
import { KarixoLogo } from "@/components/ui/KarixoLogo";
import { LoginHeroPanel, LoginPageBackground } from "@/components/auth/LoginHeroPanel";
import { broadcastAuthChange } from "@/core/hooks/useCurrentUser";
import { sanitizeRedirectUrl } from "@/core/security/redirect-url";
import {
  AUTH_ENTRIES,
  AUTH_ENTRY_LIST,
  PUBLIC_ENTRY_PATH,
  type AuthEntryDefinition,
  type AuthEntryKey,
} from "@/core/auth/entries";

/** Response body of `POST /api/auth/staff/login`. */
interface StaffLoginResponse {
  success?: boolean;
  message?: string;
  error?: string;
  reason?: string;
  loginPath?: string;
  data?: {
    user?: {
      id: string;
      username: string;
      firstName: string | null;
      lastName: string | null;
      role: string;
      mustChangePassword: boolean;
    };
    redirectPath?: string;
  };
}

export interface StaffLoginScreenProps {
  entryKey: AuthEntryKey;
  /**
   * `?next=` resolved on the SERVER (the page component reads `searchParams`).
   * Reading it here with `useSearchParams` would push the whole form into a
   * client-only Suspense boundary: the HTML would ship an empty shell and the
   * fields would only exist after hydration. Doing it on the server keeps the
   * form server-rendered, first-paint fast, and testable with plain HTTP.
   */
  initialNext?: string | null;
  /** Optional username pre-fill when bouncing between entries (never a secret). */
  initialUsername?: string | null;
}

// SSR markup must not accept credential entry or native form submission
// until React has attached the client submit handler.
const subscribeToHydration = () => () => {};
const clientIsReady = () => true;
const serverIsReady = () => false;

function StaffLoginForm({
  entry,
  next: nextRaw,
  username: usernameRaw,
}: {
  entry: AuthEntryDefinition;
  next?: string | null;
  username?: string | null;
}) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribeToHydration, clientIsReady, serverIsReady);
  const nextUrl = sanitizeRedirectUrl(nextRaw ?? null);
  // Optional pre-fill only: a username is not a credential and is re-verified
  // by the server; it just saves retyping when an account is on the wrong entry.
  const prefilledUsername = (usernameRaw ?? "").slice(0, 32).trim();

  const [username, setUsername] = useState(prefilledUsername);
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [totpRequired, setTotpRequired] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [totpError, setTotpError] = useState("");
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");

  // The other organizational entries, minus the one being viewed.
  const siblingEntries = useMemo(
    () => AUTH_ENTRY_LIST.filter((e) => e.key !== entry.key && e.credential === "username-password"),
    [entry.key]
  );

  // Auto-dismiss the "wrong entry" notice so it never becomes permanent chrome.
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 15_000);
    return () => clearTimeout(timeout);
  }, [notice]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!hydrated || loading) return;

    const trimmedUsername = username.trim();
    let invalid = false;

    if (!trimmedUsername) {
      setUsernameError("نام کاربری الزامی است");
      invalid = true;
    } else {
      setUsernameError("");
    }

    if (!password) {
      setPasswordError("رمز عبور الزامی است");
      invalid = true;
    } else {
      setPasswordError("");
    }

    if (totpRequired && !/^\d{6}$/.test(totp)) {
      setTotpError("کد ۶ رقمی برنامه احراز هویت را وارد کنید");
      invalid = true;
    } else {
      setTotpError("");
    }

    if (invalid) return;

    setLoading(true);
    setFormError("");

    try {
      const res = await fetch("/api/auth/staff/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The entry travels with the credential: the server decides whether
        // this audience may authenticate here.
        body: JSON.stringify({
          entry: entry.key,
          username: trimmedUsername,
          password,
          ...(totp ? { totp } : {}),
          ...(nextUrl ? { next: nextUrl } : {}),
        }),
      });

      const data = (await res.json()) as StaffLoginResponse;

      // ── Second factor needed ────────────────────────────────────────────
      if (data.error === "TOTP_REQUIRED") {
        const required = data.reason !== "totp_enrollment_required";
        setTotpRequired(required);
        setTotp("");
        setTotpError(data.message || "کد احراز دومرحله‌ای را وارد کنید");
        if (!required) {
          // The account has no authenticator yet and the deployment requires
          // one: re-sending the password cannot fix it.
          setFormError(data.message || "ابتدا احراز دومرحله‌ای را فعال کنید");
        }
        return;
      }

      // ── Wrong audience ──────────────────────────────────────────────────
      if (data.error === "WRONG_ENTRY") {
        const target = typeof data.loginPath === "string" ? data.loginPath : null;
        // Credential already proven → naming the owning entry is safe.
        setNotice(data.message || "این حساب در این ورودی مجاز نیست");
        showToast("error", data.message || "این حساب در این ورودی مجاز نیست");
        if (target && target.startsWith("/") && target !== entry.path) {
          const params = new URLSearchParams();
          if (nextUrl) params.set("next", nextUrl);
          params.set("username", trimmedUsername);
          const q = params.toString();
          // Small delay so the message is readable before the hand-off.
          setTimeout(() => router.push((q ? `${target}?${q}` : target) as never), 1200);
        }
        return;
      }

      if (data.error === "RATE_LIMITED") {
        setFormError(data.message || "تلاش‌های بیش از حد مجاز");
        showToast("error", data.message || "تلاش‌های بیش از حد مجاز");
        return;
      }

      if (res.ok && data.data?.user) {
        // The HttpOnly cookie is the credential; this object is only the UI
        // mirror the session store subscribes to.
        localStorage.setItem(
          "karixo_user",
          JSON.stringify({
            id: data.data.user.id,
            username: data.data.user.username,
            firstName: data.data.user.firstName ?? "",
            lastName: data.data.user.lastName ?? "",
            role: data.data.user.role,
          })
        );
        broadcastAuthChange();
        showToast("success", "خوش آمدید!");

        const destination = data.data.redirectPath;
        if (destination && destination.startsWith("/")) {
          router.push(destination as never);
        }
        return;
      }

      // Uniform failure (wrong username, wrong password, locked, disabled).
      const message = data.message || "نام کاربری یا رمز عبور نادرست است";
      setFormError(message);
      setPassword("");
      if (totpRequired) setTotp("");
      showToast("error", message);
    } catch {
      setFormError("خطا در ارتباط با سرور");
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  /** Build an entry URL carrying only non-secret context (`next`, username). */
  const hrefForEntry = (path: string) => {
    const params = new URLSearchParams();
    if (nextUrl) params.set("next", nextUrl);
    const cleaned = username.trim();
    if (cleaned) params.set("username", cleaned);
    const q = params.toString();
    return q ? `${path}?${q}` : path;
  };

  const heading = totpRequired ? "تأیید دومرحله‌ای" : entry.title;
  const subheading = totpRequired
    ? "رمز عبور تأیید شد؛ کد ۶ رقمی برنامه Authenticator را وارد کنید"
    : entry.subtitle;

  return (
    <div className="flex min-h-screen w-full min-w-0 max-w-full">
      <LoginPageBackground />

      <LoginHeroPanel
        title="کاریکسو"
        subtitle={entry.heroSubtitle}
        tagline={entry.heroTagline}
      />

      <div className="relative z-10 flex flex-1 items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md rounded-2xl border border-border/70 bg-bg/70 p-6 shadow-elevated backdrop-blur-md sm:p-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
          <div className="mb-8 flex justify-center lg:hidden">
            <KarixoLogo size={48} />
          </div>

          <div className="mb-8">
            <span className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-white/80 backdrop-blur-sm">
              <ShieldCheck size={13} aria-hidden="true" />
              {entry.label}
            </span>

            <h2 className="mb-2 text-2xl font-bold">{heading}</h2>
            <p className="text-sm text-text-secondary">{subheading}</p>
          </div>

          {notice && (
            <p
              className="mb-4 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning"
              role="status"
            >
              {notice}
            </p>
          )}

          <form method="post" onSubmit={handleSubmit} className="space-y-4" noValidate>
            <Input
              label="نام کاربری سازمانی"
              placeholder="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (usernameError) setUsernameError("");
                if (formError) setFormError("");
              }}
              icon={<User size={18} />}
              type="text"
              dir="ltr"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              disabled={!hydrated || loading}
              error={usernameError}
            />

            <div>
              <Input
                label="رمز عبور"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) setPasswordError("");
                  if (formError) setFormError("");
                }}
                icon={<Lock size={18} />}
                leftIcon={
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "پنهان کردن رمز عبور" : "نمایش رمز عبور"}
                    className="rounded-md p-1 text-text-muted transition-colors hover:text-text"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                }
                type={showPassword ? "text" : "password"}
                dir="ltr"
                autoComplete="current-password"
                required
                disabled={!hydrated || loading}
                error={passwordError}
              />
            </div>

            {totpRequired && (
              <Input
                label="کد احراز دومرحله‌ای"
                placeholder="۱۲۳۴۵۶"
                value={totp}
                onChange={(e) => {
                  setTotp(e.target.value.replace(/\D/g, "").slice(0, 6));
                  if (totpError) setTotpError("");
                }}
                icon={<KeyRound size={18} />}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                required
                disabled={!hydrated || loading}
                error={totpError}
                hint="کد ۶ رقمی برنامه Authenticator روی دستگاه شما"
              />
            )}

            {formError && (
              <p className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger" role="alert">
                {formError}
              </p>
            )}

            <Button type="submit" className="w-full" size="lg" loading={loading} disabled={!hydrated}>
              {totpRequired ? "تأیید و ورود" : "ورود امن"}
              <ArrowLeft size={18} className="mr-1" />
            </Button>
          </form>

          <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-relaxed text-text-faint">
            <Lock size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            ورود کارکنان فقط با نام کاربری و رمز عبور سازمانی انجام می‌شود. رمز عبور شما هرگز
            در مرورگر ذخیره نمی‌شود و تمام تلاش‌های ناموفق ثبت و محدود می‌شوند.
          </p>

          {/* ── Entry navigation ─────────────────────────────────────────
              Staff never land on the public screen by accident, and someone
              who wandered in here gets a one-click way out. */}
          <div className="mt-8 space-y-4 border-t border-border pt-6">
            <Link
              href={hrefForEntry(PUBLIC_ENTRY_PATH)}
              className="block text-center text-sm text-text-muted transition-colors hover:text-text-secondary"
            >
              ورود کاربران عادی (مشتری و متخصص)
            </Link>

            {siblingEntries.length > 0 && (
              <div className="space-y-2">
                <p className="text-center text-[11px] text-text-faint">سایر ورودی‌های سازمانی</p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {siblingEntries.map((sibling) => (
                    <Link
                      key={sibling.key}
                      /* Only `next` + username travel between entries — never
                         the password, never a session. */
                      href={hrefForEntry(sibling.path)}
                      className="rounded-full border border-border px-2.5 py-1 text-[11px] text-text-muted transition-colors hover:border-accent/40 hover:text-text-secondary"
                    >
                      {sibling.label}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <p className="text-center text-[11px] leading-relaxed text-text-faint">
              این صفحه مخصوص کارکنان کاریکسو است. تمام ورودها ثبت و قابل بررسی‌اند.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Screen shell keyed by entry — one thin page per organizational address. */
export function StaffLoginScreen({ entryKey, initialNext, initialUsername }: StaffLoginScreenProps) {
  const entry = AUTH_ENTRIES[entryKey];
  return <StaffLoginForm entry={entry} next={initialNext} username={initialUsername} />;
}
