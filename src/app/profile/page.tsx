"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { User, Phone, Mail, MapPin, Save, LogOut, Camera, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { showToast } from "@/components/ui/Toast";
import { LocationPicker } from "@/components/ui/LocationPicker";
import { AppPage } from "@/components/layout/AppPage";
import { PageHeader } from "@/components/ui/PageHeader";
import { broadcastAuthChange, useCurrentUser } from "@/core/hooks/useCurrentUser";
import { authHeaders } from "@/components/auth/session";
import { processImage, uploadImage } from "@/core/utils/image";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface ProfileForm {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  provinceId: string;
  citySlug: string;
  address: string;
}

function syncLocalUser(patch: Partial<Record<string, unknown>>) {
  try {
    const stored = window.localStorage.getItem("karixo_user");
    if (stored) {
      const parsed = JSON.parse(stored);
      window.localStorage.setItem("karixo_user", JSON.stringify({ ...parsed, ...patch }));
      broadcastAuthChange();
    }
  } catch {
    /* non-fatal */
  }
}

export default function ProfilePage() {
  const router = useRouter();
  const session = useCurrentUser();
  const { user } = session;

  const [draft, setDraft] = useState<ProfileForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(user?.avatarUrl ?? null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const form: ProfileForm = draft ?? {
    firstName: user?.firstName ?? "",
    lastName: user?.lastName ?? "",
    phone: user?.phone ?? "",
    email: user?.email ?? "",
    provinceId: "",
    citySlug: "",
    address: "",
  };
  const setForm = setDraft;
  const role = user?.role ?? "client";

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    playClickTick();
    try {
      const processed = await processImage(file, { maxDimension: 512, quality: 0.82 });
      const url = await uploadImage(processed.blob, "avatars", authHeaders);
      if (!url) {
        showToast("error", "خطا در بارگذاری تصویر");
        return;
      }
      const res = await fetch("/api/users/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ avatarUrl: url }),
      });
      const data = await res.json();
      if (res.ok) {
        setAvatar(url);
        syncLocalUser({ avatarUrl: url });
        playSuccessChime();
        showToast("success", "تصویر پروفایل با موفقیت ذخیره شد");
      } else {
        showToast("error", data.message || "خطا در ذخیره تصویر");
      }
    } catch {
      showToast("error", "فایل تصویر معتبر نیست");
    } finally {
      setAvatarUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleAvatarRemove = async () => {
    playClickTick();
    try {
      const res = await fetch("/api/users/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ avatarUrl: null }),
      });
      if (res.ok) {
        setAvatar(null);
        syncLocalUser({ avatarUrl: null });
        showToast("success", "تصویر پروفایل حذف شد");
      } else {
        showToast("error", "خطا در حذف تصویر");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const save = async () => {
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/users/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          address: form.address,
          provinceId: form.provinceId || undefined,
          cityId: form.citySlug || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        syncLocalUser({
          firstName: data.data.firstName,
          lastName: data.data.lastName,
          email: data.data.email,
        });
        setDraft(null);
        playSuccessChime();
        showToast("success", "پروفایل با موفقیت به‌روزرسانی شد");
      } else {
        showToast("error", data.message || "خطا در ذخیره پروفایل");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  const logout = async () => {
    if (await session.logout()) router.replace("/");
  };

  const roleLabels: Record<string, string> = {
    client: "کارفرما / مشتری",
    specialist: "متخصص تایید شده",
    admin: "مدیر سیستم",
    super_admin: "مدیر ارشد",
  };

  return (
    <AppPage maxWidth="3xl">
      <div className="space-y-6">
        <PageHeader backHref="/" backLabel="صفحه اصلی" title="تنظیمات حساب کاربری و پروفایل" />

        <div className="surface-card flex items-center gap-5 p-6">
          <div className="relative shrink-0">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img loading="lazy" decoding="async" src={avatar} alt="تصویر پروفایل" className="h-20 w-20 rounded-full border-2 border-accent/40 object-cover" />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-accent/40 bg-accent/20 text-2xl font-bold text-accent">
                {form.firstName?.[0] || "ک"}
              </div>
            )}
            <div className="absolute -bottom-1 -left-1 flex gap-1">
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarUploading}
                aria-label="تغییر تصویر"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-accent text-white shadow-lg transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                <Camera size={12} aria-hidden="true" />
              </button>
              {avatar && (
                <button
                  onClick={handleAvatarRemove}
                  aria-label="حذف تصویر"
                  className="w-7 h-7 rounded-full bg-red-600 flex items-center justify-center text-white shadow-lg hover:bg-red-500 transition-colors cursor-pointer"
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              aria-label="انتخاب تصویر پروفایل"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarChange}
            />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <h2 className="truncate text-xl font-bold text-text">{form.firstName} {form.lastName}</h2>
              <Badge variant={role === "super_admin" || role === "admin" ? "danger" : role === "specialist" ? "info" : "default"}>
                {roleLabels[role] || "کاربر"}
              </Badge>
            </div>
            <p className="text-xs text-text-muted" dir="ltr">{form.phone}</p>
          </div>
        </div>

        {/* Edit Form */}
        <div className="surface-card space-y-4 p-6 sm:p-8">
          <h3 className="mb-2 text-sm font-bold text-text">اطلاعات هویتی و مشخصات فردی</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="نام"
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              icon={<User size={16} />}
            />
            <Input
              label="نام خانوادگی"
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              icon={<User size={16} />}
            />
            <Input
              label="شماره تلفن همراه"
              value={form.phone}
              disabled
              dir="ltr"
              icon={<Phone size={16} />}
              hint="شماره همراه احراز شده غیرقابل تغییر است"
            />
            <Input
              label="آدرس ایمیل"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              type="email"
              dir="ltr"
              icon={<Mail size={16} />}
            />
            <LocationPicker
              provinceSlug={form.provinceId}
              citySlug={form.citySlug}
              onChange={({ provinceSlug, citySlug }) =>
                setForm({ ...form, provinceId: provinceSlug, citySlug })
              }
              className="sm:col-span-2"
            />
          </div>
          <Input
            label="نشانی محل سکونت / دفتر"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            icon={<MapPin size={16} />}
          />

          <div className="flex justify-end pt-3">
            <Button onClick={save} loading={saving} className="cta-shine">
              <Save size={15} />
              ذخیره تغییرات حساب
            </Button>
          </div>
        </div>

        <div className="surface-card p-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="mb-0.5 text-sm font-bold text-text">خروج از حساب کاربری</h3>
              <p className="text-xs text-text-muted">نشست امن شما در این دستگاه پایان می‌یابد</p>
            </div>
            <Button variant="danger" size="sm" onClick={logout} className="rounded-xl text-xs">
              <LogOut size={14} className="ml-1.5" />
              خروج از حساب
            </Button>
          </div>
        </div>

        {/* Account Deletion Card */}
        <AccountDeletionCard />
      </div>
    </AppPage>
  );
}

// ─── Account Deletion Component ─────────────────────────────────────────────
function AccountDeletionCard() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  const handleDelete = async () => {
    if (confirmText !== "حذف حساب") {
      showToast("error", "لطفاً عبارت تأیید را دقیق وارد کنید");
      return;
    }

    setLoading(true);
    playClickTick();
    try {
      const res = await fetch("/api/users/profile/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      const data = await res.json();

      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "حساب شما حذف شد");
        // Clear local session data
        try {
          localStorage.removeItem("karixo_user");
          localStorage.removeItem("karixo_cookie_consent");
        } catch {}
        broadcastAuthChange();
        setTimeout(() => router.push("/"), 2000);
      } else if (data.error === "ACTIVE_PROJECT") {
        showToast("error", data.message);
        setOpen(false);
      } else {
        showToast("error", data.message || "خطا در حذف حساب");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-danger/20 bg-surface p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="mb-0.5 flex items-center gap-2 text-sm font-bold text-text">
            <Trash2 size={16} className="text-danger" />
            حذف حساب کاربری
          </h3>
          <p className="text-xs text-text-muted">
            حذف دائمی حساب و اطلاعات شخصی. اطلاعات مالی طبق مقررات نگهداری می‌شود.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
          className="rounded-xl text-xs border-red-500/30 text-red-400 hover:bg-red-500/10"
        >
          درخواست حذف حساب
        </Button>
      </div>

      {/* Deletion Dialog */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            aria-label="بستن پنجره حذف حساب"
            onClick={() => !loading && setOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className="relative w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-3xl p-6 shadow-2xl"
          >
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center">
                <Trash2 size={18} className="text-red-400" />
              </div>
              <div>
                <h3 id="delete-account-title" className="font-bold text-white">حذف حساب کاربری</h3>
                <p className="text-xs text-zinc-500">این عمل غیرقابل بازگشت است</p>
              </div>
            </div>

            {/* Warning */}
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 mb-4">
              <p className="text-xs text-amber-300 leading-relaxed">
                <strong>توجه:</strong> پس از حذف حساب:
              </p>
              <ul className="text-xs text-amber-300/80 mt-2 space-y-1 list-disc list-inside">
                <li>اطلاعات شخصی شما (نام، ایمیل، تصویر) حذف می‌شود</li>
                <li>تمام نشست‌های فعال شما باطل می‌شود</li>
                <li>اطلاعات مالی و تراکنش‌ها طبق مقررات نگهداری می‌شود</li>
                <li>پیام‌ها و نظرات قبلی حفظ می‌شوند</li>
              </ul>
            </div>

            {/* Active project warning */}
            <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3 mb-4">
              <p className="text-xs text-blue-300">
                اگر پروژه فعال یا پرداخت در جریان دارید، ابتدا باید آن‌ها را تکمیل یا لغو کنید.
              </p>
            </div>

            {/* Reason */}
            <div className="mb-4">
              <label className="block text-xs font-medium text-zinc-400">
                <span className="mb-2 block">دلیل حذف (اختیاری)</span>
                <textarea
                  aria-label="دلیل حذف حساب"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="دلیل حذف حساب خود را بنویسید..."
                  rows={2}
                  maxLength={500}
                  disabled={loading}
                  className="w-full bg-zinc-950/60 border border-zinc-800 rounded-xl p-3 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-red-500/50 transition-colors resize-none"
                />
              </label>
            </div>

            {/* Confirm */}
            <div className="mb-4">
              <label className="block text-xs font-medium text-zinc-400">
                <span className="mb-2 block">
                  برای تأیید، عبارت <span className="text-red-400 font-bold">حذف حساب</span> را وارد کنید
                </span>
                <input
                  type="text"
                  aria-label="تأیید حذف حساب"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="حذف حساب"
                  disabled={loading}
                  dir="rtl"
                  className="w-full bg-zinc-950/60 border border-zinc-800 rounded-xl p-3 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-red-500/50 transition-colors"
                />
              </label>
            </div>

            {/* Actions */}
            <div className="flex gap-2">
              <Button
                onClick={() => setOpen(false)}
                disabled={loading}
                className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-xl"
              >
                انصراف
              </Button>
              <Button
                onClick={handleDelete}
                loading={loading}
                disabled={confirmText !== "حذف حساب"}
                className="flex-1 bg-red-600 hover:bg-red-500 text-white rounded-xl"
              >
                <Trash2 size={14} className="ml-1.5" />
                حذف دائمی حساب
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
