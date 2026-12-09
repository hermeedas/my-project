"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import { ArrowRight, Ban, CheckCircle, Shield, Save, Search, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { formatToman, formatRelativeTime, formatJalaliDate } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import type { Role } from "@/core/auth/rbac";

interface AdminUser {
  id: string;
  phone: string;
  firstName: string;
  lastName: string;
  role: Role;
  isActive: boolean;
  isVerified: boolean;
  registeredAt: string;
  totalRequests: number;
  totalSpent: number;
  lastLoginAt: string;
}

// Only marketplace roles are edited here. Organizational roles carry a staff
// profile, credentials and hierarchy rules, so they are granted exclusively
// from `/admin/system-users`.
const roleOptions = [
  { id: "client", label: "کارفرما" },
  { id: "specialist", label: "متخصص" },
];

const STAFF_ROLES = new Set(["moderator", "support_agent", "financial_manager", "admin", "super_admin"]);

const roleLabels: Record<string, string> = {
  client: "کارفرما",
  specialist: "متخصص",
  moderator: "ناظم محتوا",
  support_agent: "پشتیبان",
  financial_manager: "مدیر مالی",
  admin: "مدیر سیستم",
  super_admin: "مدیر ارشد",
};

export default function AdminUserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedRole, setSelectedRole] = useState("");
  const [confirmAction, setConfirmAction] = useState<"block" | "activate" | null>(null);

  useEffect(() => {
    fetch(`/api/admin/users/${id}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) {
          setUser(d.data);
          setSelectedRole(d.data.role);
        }
      })
      .finally(() => setLoading(false));
  }, [id]);

  const saveRole = async () => {
    if (!user) return;
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: selectedRole }),
      });
      const data = await res.json();
      if (res.ok) {
        setUser(data.data);
        playSuccessChime();
        showToast("success", `نقش کاربر به «${roleLabels[selectedRole]}» ارتقا یافت`);
      } else {
        showToast(
          "error",
          data.error === "STEP_UP_REQUIRED"
            ? "برای تغییر نقش، ابتدا از تنظیمات امنیت حساب احراز مجدد کنید"
            : data.message || "خطا در تغییر نقش"
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async () => {
    if (!user) return;
    playClickTick();
    const next = !user.isActive;
    const res = await fetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: next }),
    });
    const data = await res.json();
    if (res.ok) {
      setUser(data.data);
      playSuccessChime();
      showToast(next ? "success" : "warning", next ? "حساب کاربر فعال شد" : "حساب کاربر مسدود شد");
    } else {
      showToast(
        "error",
        data.error === "STEP_UP_REQUIRED"
          ? "برای تغییر وضعیت، ابتدا از تنظیمات امنیت حساب احراز مجدد کنید"
          : data.message || "خطا"
      );
    }
    setConfirmAction(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] p-6 max-w-4xl mx-auto flex items-center justify-center text-xs text-zinc-400">
        در حال بارگذاری مشخصات کاربر...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center flex-col gap-4">
        <Search size={48} className="text-zinc-600" aria-hidden="true" />
        <p className="text-zinc-400">کاربر یافت نشد</p>
        <Link href="/admin/users"><Button variant="outline" className="border-zinc-800 text-xs">بازگشت</Button></Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/admin/users" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
            <ArrowRight size={16} />
            <span>بازگشت به فهرست کاربران</span>
          </Link>
          <h1 className="font-bold text-sm text-white">مشخصات و دسترسی کاربر</h1>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        {/* Profile header */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="w-20 h-20 rounded-2xl bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center text-2xl font-bold shrink-0">
              {user.firstName[0]}
            </div>
            <div className="flex-1 text-center sm:text-right">
              <div className="flex items-center gap-2 justify-center sm:justify-start flex-wrap mb-1">
                <h2 className="text-xl font-bold text-white">{user.firstName} {user.lastName}</h2>
                <Badge variant={user.isActive ? "success" : "danger"} size="sm">
                  {user.isActive ? "فعال" : "مسدود"}
                </Badge>
                <Badge variant="info" size="sm">{roleLabels[user.role]}</Badge>
              </div>
              <p className="text-xs text-zinc-400" dir="ltr">{user.phone}</p>
              <p className="text-[10px] text-zinc-500 mt-1">آخرین فعالیت: {formatRelativeTime(user.lastLoginAt)}</p>
            </div>
            <Button
              variant={user.isActive ? "danger" : "success"}
              className="text-xs font-bold rounded-xl"
              onClick={() => setConfirmAction(user.isActive ? "block" : "activate")}
            >
              {user.isActive ? <><Ban size={14} className="ml-1" /> مسدودسازی</> : <><CheckCircle size={14} className="ml-1" /> فعال‌سازی</>}
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 card-lift">
            <div className="text-xs text-zinc-400 mb-1">تاریخ ثبت‌نام</div>
            <div className="font-bold text-white text-sm">{user.registeredAt}</div>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 card-lift">
            <div className="text-xs text-zinc-400 mb-1">تعداد کل سفارش‌ها</div>
            <div className="font-bold text-white text-sm">{user.totalRequests.toLocaleString("fa-IR")}</div>
          </div>
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-5 card-lift">
            <div className="text-xs text-zinc-400 mb-1">مجموع گردش مالی</div>
            <div className="font-bold text-emerald-400 text-sm">{formatToman(user.totalSpent)}</div>
          </div>
        </div>

        {/* Role management */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <Shield size={18} className="text-blue-400" />
            <h3 className="font-bold text-sm text-white">تغییر سطح نقش و دسترسی کاربر (RBAC)</h3>
          </div>
          <div className="max-w-sm">
            <SearchPicker
              options={roleOptions}
              value={selectedRole}
              onChange={(opt) => setSelectedRole(opt?.id || "")}
              label="نقش جدید"
              placeholder="انتخاب نقش کارفرما یا متخصص"
            />
          </div>
          <div className="pt-2">
            <Button onClick={saveRole} loading={saving} disabled={selectedRole === user.role} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
              <Save size={14} className="ml-1" />
              ذخیره تغییر نقش
            </Button>
          </div>
          <p className="text-xs text-zinc-500 leading-relaxed">
            {STAFF_ROLES.has(user.role)
              ? "این حساب سازمانی است؛ نقش، وضعیت و تایید آن فقط از پنل مدیریت کارکنان قابل تغییر است."
              : "تغییر نقش بلافاصله در کل نشست‌ها اعمال و در لاگ ممیزی ثبت می‌شود و به احراز مجدد تازه نیاز دارد."}
          </p>
          <p className="text-xs text-zinc-500 leading-relaxed">
            اعطای نقش‌های سازمانی از مسیر{" "}
            <Link href="/admin/system-users" className="underline hover:text-white">
              مدیریت کارکنان
            </Link>{" "}
            انجام می‌شود.
          </p>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={toggleActive}
        title={confirmAction === "block" ? "مسدودسازی حساب کاربر؟" : "فعال‌سازی حساب کاربر؟"}
        description={
          confirmAction === "block"
            ? "کاربر مسدود شده امکان ورود یا استفاده از خدمات را نخواهد داشت."
            : "حساب کاربر به وضعیت فعال بازگردانده می‌شود."
        }
        confirmText={confirmAction === "block" ? "مسدود کن" : "فعال کن"}
        variant={confirmAction === "block" ? "danger" : "info"}
      />
    </div>
  );
}
