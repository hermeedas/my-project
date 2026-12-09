"use client";

// ─── STAFF / ORGANIZATIONAL ACCOUNTS (SUPER-ADMIN PANEL) ───────────────────
// One screen to create and govern every organizational account:
//
//   role + username + password  →  the credential pair the person logs in with
//                                   (never the phone; phone + OTP is public-only)
//
// Rules that are enforced on the SERVER and only *reflected* here:
//   • the role dropdown never offers `super_admin` (it exists only through the
//     deployment environment) and a non-super-admin cannot grant `admin`;
//   • the password must satisfy the shared policy (12+ chars, 3 character
//     classes, not containing the username or name);
//   • every write requires a fresh second factor (step-up), otherwise the API
//     answers 403 STEP_UP_REQUIRED and this screen explains what to do;
//   • a generated temporary password is shown once and never stored anywhere
//     except as a scrypt verifier.
//
// The password is never rendered by any GET: it only exists in this form.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Ban,
  Check,
  CheckCircle,
  Copy,
  History,
  KeyRound,
  Lock,
  LogOut as LogOutIcon,
  PauseCircle,
  Pencil,
  PlayCircle,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
  Shuffle,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Drawer } from "@/components/ui/Drawer";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import {
  checkPassword,
  checkUsername,
  generateStrongPassword,
} from "@/core/auth/staff-credentials";

interface StaffRole {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
}

interface StaffUser {
  id: string;
  userId: string | null;
  username: string | null;
  phone: string;
  email: string | null;
  firstName: string;
  lastName: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  isActive: boolean;
  mustResetPassword: boolean;
  mustChangePassword: boolean | null;
  lockedUntil: string | null;
  failedLoginAttempts: number | null;
  status: string;
  suspendedReason: string | null;
  lastLoginAt: string | null;
  lastLoginIp: string | null;
  createdAt: string;
}

const EMPTY_FORM = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  roleId: "",
  username: "",
  password: "",
  mustChangePassword: true,
};

/** Roles that may be assigned from this panel at all. */
const ASSIGNABLE_FALLBACK = ["moderator", "support_agent", "financial_manager", "admin"];

const passwordScoreLabel = ["بسیار ضعیف", "ضعیف", "متوسط", "قوی", "بسیار قوی"];
const passwordScoreTone = ["bg-red-500", "bg-red-500", "bg-amber-500", "bg-lime-500", "bg-emerald-500"];

export default function SystemUsersPage() {
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [showCreatePassword, setShowCreatePassword] = useState(false);

  const [editTarget, setEditTarget] = useState<StaffUser | null>(null);
  const [editRoleId, setEditRoleId] = useState("");
  const [editUsername, setEditUsername] = useState("");

  const [resetTarget, setResetTarget] = useState<StaffUser | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetMustChange, setResetMustChange] = useState(true);
  const [resetShow, setResetShow] = useState(false);
  const [resetSaving, setResetSaving] = useState(false);

  const [actionConfirm, setActionConfirm] = useState<{
    type: "logout" | "toggle" | "suspend" | "unsuspend" | "delete" | "unlock";
    user: StaffUser;
  } | null>(null);
  const [historyUser, setHistoryUser] = useState<StaffUser | null>(null);
  const [historyLogs, setHistoryLogs] = useState<
    Array<{ id: string; action: string; module: string; result: string; ipAddress: string | null; browser: string | null; os: string | null; createdAt: string }>
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchUsersData = async () => {
    const [usersRes, rolesRes] = await Promise.all([
      fetch("/api/admin/system-users").then((r) => r.json()),
      fetch("/api/admin/roles").then((r) => r.json()),
    ]);
    return { usersRes, rolesRes };
  };

  const load = async () => {
    setLoading(true);
    try {
      const { usersRes, rolesRes } = await fetchUsersData();
      if (usersRes.success) setUsers(usersRes.data);
      if (rolesRes.success) setRoles(rolesRes.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchUsersData()
      .then(({ usersRes, rolesRes }) => {
        if (!active) return;
        if (usersRes.success) setUsers(usersRes.data);
        if (rolesRes.success) setRoles(rolesRes.data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  /** Roles the panel may assign. super_admin is deliberately excluded. */
  const assignableRoles = useMemo(
    () => roles.filter((r) => ASSIGNABLE_FALLBACK.includes(r.key)),
    [roles]
  );

  const usernameCheck = useMemo(() => checkUsername(form.username), [form.username]);
  const passwordCheck = useMemo(
    () =>
      checkPassword(form.password, {
        username: form.username,
        firstName: form.firstName,
        lastName: form.lastName,
      }),
    [form.password, form.username, form.firstName, form.lastName]
  );

  const filtered = users.filter((u) => {
    const haystack = `${u.firstName} ${u.lastName} ${u.username ?? ""} ${u.phone}`;
    if (search && !haystack.includes(search)) return false;
    if (roleFilter && u.roleId !== roleFilter) return false;
    return true;
  });

  // One timestamp per render pass (never `Date.now()` inside the render body).
  const [now] = useState(() => Date.now());
  const isLocked = (u: StaffUser) =>
    !!u.lockedUntil && new Date(u.lockedUntil).getTime() > now;

  const copyToClipboard = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast("success", `${label} کپی شد`);
    } catch {
      showToast("error", "کپی ممکن نشد؛ متن را دستی انتخاب کنید");
    }
  };

  const create = async () => {
    if (!form.firstName || !form.lastName || !form.phone || !form.roleId) {
      showToast("error", "نام، نام خانوادگی، شماره موبایل و نقش الزامی هستند");
      return;
    }
    if (!usernameCheck.ok) {
      showToast("error", usernameCheck.error || "نام کاربری نامعتبر است");
      return;
    }
    if (!passwordCheck.ok) {
      showToast("error", passwordCheck.errors[0] || "رمز عبور نامعتبر است");
      return;
    }

    setCreating(true);
    playClickTick();
    try {
      const res = await fetch("/api/admin/system-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone.replace(/[\s\-()]+/g, ""),
          email: form.email || undefined,
          roleId: form.roleId,
          username: usernameCheck.normalized,
          password: form.password,
          mustChangePassword: form.mustChangePassword,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "حساب سازمانی ایجاد شد");
        setCreateOpen(false);
        setForm({ ...EMPTY_FORM });
        setShowCreatePassword(false);
        load();
      } else {
        showToast("error", data.message || "خطا در ایجاد حساب");
      }
    } finally {
      setCreating(false);
    }
  };

  const runAction = async () => {
    if (!actionConfirm) return;
    setActionLoading(true);
    playClickTick();
    const { type, user } = actionConfirm;
    const body =
      type === "logout"
        ? { forceLogout: true }
        : type === "suspend"
        ? { suspend: true, reason: "تعلیق توسط مدیر" }
        : type === "unsuspend"
        ? { suspend: false }
        : type === "unlock"
        ? { unlock: true }
        : { isActive: !user.isActive };

    try {
      const res = await fetch(`/api/admin/system-users/${user.id}`, {
        method: type === "delete" ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: type === "delete" ? undefined : JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "عملیات انجام شد");
        load();
      } else {
        showToast("error", data.message || "خطا در اجرای عملیات");
      }
    } finally {
      setActionLoading(false);
      setActionConfirm(null);
    }
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    playClickTick();

    const payload: Record<string, unknown> = {
      firstName: editTarget.firstName,
      lastName: editTarget.lastName,
      email: editTarget.email,
      roleId: editRoleId || editTarget.roleId,
    };
    if (editUsername.trim() && editUsername.trim() !== (editTarget.username ?? "")) {
      const check = checkUsername(editUsername);
      if (!check.ok) {
        showToast("error", check.error || "نام کاربری نامعتبر است");
        return;
      }
      payload.username = check.normalized;
    }

    const res = await fetch(`/api/admin/system-users/${editTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok) {
      playSuccessChime();
      showToast("success", data.message || "تغییرات ذخیره شد");
      setEditTarget(null);
      load();
    } else {
      showToast("error", data.message || "خطا");
    }
  };

  const submitPasswordReset = async () => {
    if (!resetTarget) return;
    if (!resetPassword) {
      showToast("error", "رمز عبور جدید را وارد یا تولید کنید");
      return;
    }
    const check = checkPassword(resetPassword, {
      username: resetTarget.username ?? undefined,
      firstName: resetTarget.firstName,
      lastName: resetTarget.lastName,
    });
    if (!check.ok) {
      showToast("error", check.errors[0] || "رمز عبور نامعتبر است");
      return;
    }

    setResetSaving(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/system-users/${resetTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: resetPassword, mustChangePassword: resetMustChange }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "رمز عبور بازنشانی شد");
        setResetTarget(null);
        setResetPassword("");
        setResetShow(false);
        load();
      } else {
        showToast("error", data.message || "خطا در بازنشانی رمز");
      }
    } finally {
      setResetSaving(false);
    }
  };

  const actionMeta = {
    logout: { title: "خروج اجباری از همه دستگاه‌ها؟", description: "تمام نشست‌های فعال این کاربر بلافاصله خاتمه می‌یابد.", variant: "danger" as const, confirmText: "خروج اجباری" },
    toggle: { title: "تغییر وضعیت فعالیت؟", description: "کاربر غیرفعال نمی‌تواند وارد پنل شود و نشست‌هایش بسته می‌شود.", variant: "danger" as const, confirmText: "تایید" },
    suspend: { title: "تعلیق موقت کارمند؟", description: "دسترسی کارمند بلافاصله قطع و تمام نشست‌های فعال او خاتمه می‌یابد.", variant: "danger" as const, confirmText: "تعلیق کن" },
    unsuspend: { title: "رفع تعلیق کارمند؟", description: "دسترسی کارمند به پنل بازگردانده می‌شود.", variant: "info" as const, confirmText: "رفع تعلیق" },
    unlock: { title: "رفع قفل ورود؟", description: "شمارندهٔ تلاش‌های ناموفق صفر و قفل ورود برداشته می‌شود.", variant: "info" as const, confirmText: "رفع قفل" },
    delete: { title: "حذف کارمند؟", description: "ورود این حساب بسته می‌شود و نام کاربری آزاد می‌گردد؛ سوابق حسابرسی حفظ می‌شود.", variant: "danger" as const, confirmText: "حذف کن" },
  };

  const openHistory = async (user: StaffUser) => {
    setHistoryUser(user);
    setHistoryLoading(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/system-users/${user.id}/activity`);
      const data = await res.json();
      if (data.success) setHistoryLogs(data.data.logs);
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#050507]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">کاربران سازمانی و کادر مدیریت</h1>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
            <UserPlus size={14} className="ml-1" />
            حساب سازمانی جدید
          </Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4 text-[11px] leading-relaxed text-blue-200/80 flex items-start gap-2">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" />
          <span>
            ورود کارکنان فقط با <b>نام کاربری و رمز عبور سازمانی</b> انجام می‌شود؛ شماره موبایل
            فقط برای کاربران عادی است. حساب «مدیر ارشد» از متغیرهای محیطی ساخته می‌شود و از این
            صفحه قابل تغییر نیست.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
          <Input placeholder="جستجوی نام، نام کاربری یا شماره..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search size={15} />} className="bg-zinc-950" />
          <SearchPicker
            options={roles.filter((r) => r.key !== "super_admin").map((r) => ({ id: r.id, label: r.name }))}
            value={roleFilter}
            onChange={(opt) => setRoleFilter(opt?.id || "")}
            placeholder="فیلتر بر اساس نقش سازمانی..."
          />
        </div>

        {loading ? (
          <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-3xl bg-zinc-900/60" />)}</div>
        ) : filtered.length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState icon={<Users size={40} className="text-zinc-600" />}
              title="حسابی با این مشخصات یافت نشد"
              description="حساب سازمانی جدیدی بسازید و نام کاربری و رمز عبور آن را تعیین کنید"
              action={<Button onClick={() => setCreateOpen(true)} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl mt-3">افزودن حساب</Button>}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((user) => (
              <div key={user.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 hover:border-blue-500/40 transition-all card-lift">
                <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                  <div className="flex items-center gap-3.5 flex-1 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center font-bold text-base shrink-0">
                      {user.firstName[0]}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="font-bold text-sm text-white">{user.firstName} {user.lastName}</span>
                        <Badge variant="info" size="sm">{user.roleName}</Badge>
                        <Badge variant={user.isActive ? "success" : "danger"} size="sm">
                          {user.isActive ? "فعال" : "غیرفعال"}
                        </Badge>
                        {user.status === "suspended" && <Badge variant="danger" size="sm">تعلیق‌شده</Badge>}
                        {isLocked(user) && <Badge variant="warning" size="sm">قفل ورود</Badge>}
                        {(user.mustChangePassword ?? user.mustResetPassword) && (
                          <Badge variant="warning" size="sm">تغییر رمز اجباری</Badge>
                        )}
                        {!user.username && <Badge variant="danger" size="sm">بدون ورود</Badge>}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400" dir="ltr">
                        {user.username && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                            <KeyRound size={11} />
                            {user.username}
                          </span>
                        )}
                        <span>{user.phone}</span>
                        {user.email ? <span className="text-zinc-500">• {user.email}</span> : null}
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-1">
                        آخرین ورود: {user.lastLoginAt ? formatRelativeTime(user.lastLoginAt) : "تاکنون وارد نشده"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => { setEditTarget(user); setEditRoleId(user.roleId); setEditUsername(user.username ?? ""); }}>
                      <Pencil size={13} className="ml-1" />
                      ویرایش
                    </Button>
                    <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => { setResetTarget(user); setResetPassword(""); setResetMustChange(true); setResetShow(false); }}>
                      <KeyRound size={13} className="ml-1" />
                      رمز عبور
                    </Button>
                    {isLocked(user) && (
                      <Button variant="outline" size="sm" className="text-xs border-zinc-800 text-amber-400" onClick={() => setActionConfirm({ type: "unlock", user })}>
                        <Unlock size={13} className="ml-1" />
                        رفع قفل
                      </Button>
                    )}
                    <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => setActionConfirm({ type: "logout", user })}>
                      <LogOutIcon size={13} className="ml-1" />
                      خروج اجباری
                    </Button>
                    <Button
                      variant={user.isActive ? "danger" : "success"}
                      size="sm"
                      className="text-xs font-bold"
                      onClick={() => setActionConfirm({ type: "toggle", user })}
                    >
                      {user.isActive ? <Ban size={13} className="ml-1" /> : <CheckCircle size={13} className="ml-1" />}
                      {user.isActive ? "غیرفعال" : "فعال"}
                    </Button>
                    {user.status === "suspended" ? (
                      <Button variant="success" size="sm" className="text-xs font-bold" onClick={() => setActionConfirm({ type: "unsuspend", user })}>
                        <PlayCircle size={13} className="ml-1" />
                        رفع تعلیق
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" className="text-xs border-zinc-800 text-amber-400" onClick={() => setActionConfirm({ type: "suspend", user })}>
                        <PauseCircle size={13} className="ml-1" />
                        تعلیق
                      </Button>
                    )}
                    <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => openHistory(user)}>
                      <History size={13} className="ml-1" />
                      تاریخچه
                    </Button>
                    <Button variant="danger" size="sm" className="text-xs" onClick={() => setActionConfirm({ type: "delete", user })}>
                      <Trash2 size={13} className="ml-1" />
                      حذف
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* ── Create ─────────────────────────────────────────────────────── */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="ایجاد حساب سازمانی">
        <div className="space-y-4 py-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <Input label="نام" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required className="bg-zinc-950" />
            <Input label="نام خانوادگی" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required className="bg-zinc-950" />
          </div>
          <Input label="شماره موبایل" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="09123456789" required className="bg-zinc-950" hint="برای تماس و سوابق؛ ورود با شماره انجام نمی‌شود" />
          <Input label="ایمیل (اختیاری)" dir="ltr" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="bg-zinc-950" />
          <SearchPicker
            label="نقش سازمانی"
            options={assignableRoles.map((r) => ({ id: r.id, label: r.name, sublabel: r.isSystem ? "نقش سیستمی" : "نقش سفارشی" }))}
            value={form.roleId}
            onChange={(opt) => setForm({ ...form, roleId: opt?.id || "" })}
            placeholder="انتخاب نقش"
            required
          />

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-3">
            <p className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
              <KeyRound size={13} />
              ورود حساب: نام کاربری و رمز عبور
            </p>

            <Input
              label="نام کاربری"
              dir="ltr"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="moderator.ali"
              required
              autoComplete="off"
              spellCheck={false}
              className="bg-zinc-950 font-mono"
              error={form.username && !usernameCheck.ok ? usernameCheck.error : undefined}
              hint="حروف کوچک انگلیسی، عدد، نقطه، خط تیره و زیرخط (۳ تا ۳۲ کاراکتر)"
            />

            <Input
              label="رمز عبور"
              dir="ltr"
              type={showCreatePassword ? "text" : "password"}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="حداقل ۱۲ کاراکتر"
              required
              autoComplete="new-password"
              className="bg-zinc-950 font-mono"
              error={form.password && !passwordCheck.ok ? passwordCheck.errors[0] : undefined}
              leftIcon={
                <button type="button" onClick={() => setShowCreatePassword((v) => !v)} className="text-[10px] text-zinc-400 hover:text-white" tabIndex={-1}>
                  {showCreatePassword ? "پنهان" : "نمایش"}
                </button>
              }
            />

            {form.password && (
              <div className="space-y-1">
                <div className="flex gap-1">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className={`h-1 flex-1 rounded-full ${i < passwordCheck.score ? passwordScoreTone[passwordCheck.score] : "bg-zinc-800"}`} />
                  ))}
                </div>
                <p className="text-[10px] text-zinc-500">
                  {passwordScoreLabel[passwordCheck.score]}
                  {passwordCheck.errors.length > 0 ? ` — ${passwordCheck.errors[0]}` : ""}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="text-[10px] border-zinc-700"
                onClick={() => {
                  const generated = generateStrongPassword(24);
                  setForm({ ...form, password: generated });
                  setShowCreatePassword(true);
                  showToast("success", "رمز عبور قوی تولید شد؛ آن را کپی و به‌صورت امن تحویل دهید");
                }}
              >
                <Shuffle size={12} className="ml-1" />
                تولید رمز قوی
              </Button>
              {form.password && (
                <Button variant="outline" size="sm" className="text-[10px] border-zinc-700" onClick={() => copyToClipboard(form.password, "رمز عبور")}>
                  <Copy size={12} className="ml-1" />
                  کپی
                </Button>
              )}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                aria-label="تغییر اجباری رمز در اولین ورود"
                checked={form.mustChangePassword}
                onChange={(e) => setForm({ ...form, mustChangePassword: e.target.checked })}
                className="h-3.5 w-3.5 accent-blue-500"
              />
              تغییر اجباری رمز در اولین ورود
            </label>
          </div>

          <div className="flex gap-2 pt-2">
            <Button className="flex-1 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl" onClick={create} loading={creating}>
              <ShieldCheck size={16} className="ml-1" />
              ایجاد حساب و تعیین ورود
            </Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setCreateOpen(false)}>انصراف</Button>
          </div>
        </div>
      </Modal>

      {/* ── Password reset ─────────────────────────────────────────────── */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `تعیین رمز عبور «${resetTarget.firstName} ${resetTarget.lastName}»` : ""}
      >
        <div className="space-y-4 py-2 text-xs">
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
            با ذخیره، رمز فعلی باطل و تمام نشست‌های فعال این کاربر خاتمه می‌یابد. رمز جدید فقط
            یک بار نمایش داده می‌شود؛ آن را از مسیر امن به کاربر برسانید.
          </p>

          <Input
            label="رمز عبور جدید"
            dir="ltr"
            type={resetShow ? "text" : "password"}
            value={resetPassword}
            onChange={(e) => setResetPassword(e.target.value)}
            placeholder="حداقل ۱۲ کاراکتر"
            autoComplete="new-password"
            className="bg-zinc-950 font-mono"
            leftIcon={
              <button type="button" onClick={() => setResetShow((v) => !v)} className="text-[10px] text-zinc-400 hover:text-white" tabIndex={-1}>
                {resetShow ? "پنهان" : "نمایش"}
              </button>
            }
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="text-[10px] border-zinc-700"
              onClick={() => {
                setResetPassword(generateStrongPassword(24));
                setResetShow(true);
              }}
            >
              <Shuffle size={12} className="ml-1" />
              تولید رمز قوی
            </Button>
            {resetPassword && (
              <Button variant="outline" size="sm" className="text-[10px] border-zinc-700" onClick={() => copyToClipboard(resetPassword, "رمز عبور")}>
                <Copy size={12} className="ml-1" />
                کپی
              </Button>
            )}
          </div>

          <label className="flex items-center gap-2 text-[11px] text-zinc-400">
            <input type="checkbox" aria-label="تغییر اجباری رمز در ورود بعدی" checked={resetMustChange} onChange={(e) => setResetMustChange(e.target.checked)} className="h-3.5 w-3.5 accent-blue-500" />
            تغییر اجباری رمز در ورود بعدی
          </label>

          <div className="flex gap-2 pt-2">
            <Button className="flex-1 bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl" onClick={submitPasswordReset} loading={resetSaving}>
              <Lock size={15} className="ml-1" />
              ذخیره رمز جدید
            </Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setResetTarget(null)}>انصراف</Button>
          </div>
        </div>
      </Modal>

      {/* ── Edit ───────────────────────────────────────────────────────── */}
      <Drawer open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title="ویرایش حساب سازمانی" side="left">
        {editTarget && (
          <div className="space-y-4 text-xs">
            <Input label="نام" value={editTarget.firstName} onChange={(e) => setEditTarget({ ...editTarget, firstName: e.target.value })} className="bg-zinc-950" />
            <Input label="نام خانوادگی" value={editTarget.lastName} onChange={(e) => setEditTarget({ ...editTarget, lastName: e.target.value })} className="bg-zinc-950" />
            <Input label="ایمیل" dir="ltr" value={editTarget.email || ""} onChange={(e) => setEditTarget({ ...editTarget, email: e.target.value })} className="bg-zinc-950" />
            <Input
              label="نام کاربری ورود"
              dir="ltr"
              value={editUsername}
              onChange={(e) => setEditUsername(e.target.value)}
              className="bg-zinc-950 font-mono"
              placeholder="بدون تغییر = بدون ویرایش"
              hint="تغییر نام کاربری فوراً اعمال می‌شود و نشست‌های فعال بسته نمی‌شوند"
            />
            <SearchPicker
              label="نقش سازمانی"
              options={assignableRoles.map((r) => ({ id: r.id, label: r.name }))}
              value={editRoleId}
              onChange={(opt) => setEditRoleId(opt?.id || "")}
              placeholder="انتخاب نقش جدید"
            />
            <p className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-[10px] leading-relaxed text-zinc-400">
              تغییر نقش، نشست‌های فعال کاربر را خاتمه می‌دهد تا دسترسی جدید از ورود بعدی اعمال شود.
            </p>
            <Button className="w-full bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl py-3" onClick={saveEdit}>
              <Check size={15} className="ml-1" />
              ذخیره تغییرات
            </Button>
            {editUsername.trim() && editUsername.trim() !== (editTarget.username ?? "") && (
              <p className="text-center text-[10px] text-zinc-500">
                <RefreshCw size={11} className="ml-1 inline" />
                نام کاربری به «{checkUsername(editUsername).normalized || "—"}» تغییر می‌کند
              </p>
            )}
          </div>
        )}
      </Drawer>

      {/* ── Activity history ──────────────────────────────────────────── */}
      <Drawer
        open={Boolean(historyUser)}
        onClose={() => setHistoryUser(null)}
        title={historyUser ? `تاریخچه فعالیت «${historyUser.firstName} ${historyUser.lastName}»` : ""}
        side="left"
        size="lg"
      >
        {historyLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-2xl bg-zinc-900/60" />
            ))}
          </div>
        ) : historyLogs.length === 0 ? (
          <EmptyState icon={<ScrollText size={40} className="text-zinc-600" />} title="فعالیتی ثبت نشده است" />
        ) : (
          <div className="space-y-2 text-xs">
            {historyLogs.map((log) => (
              <div key={log.id} className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-3">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <span className="font-bold text-white text-xs">{log.action}</span>
                  <Badge variant={log.result === "success" ? "success" : "danger"} size="sm">
                    {log.result === "success" ? "موفق" : "ناموفق"}
                  </Badge>
                </div>
                <div className="text-[10px] text-zinc-400 flex flex-wrap gap-2">
                  <span>{log.ipAddress || "IP نامشخص"}</span>
                  <span>{formatRelativeTime(log.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(actionConfirm)}
        onClose={() => setActionConfirm(null)}
        onConfirm={runAction}
        title={actionConfirm ? actionMeta[actionConfirm.type].title : ""}
        description={actionConfirm ? actionMeta[actionConfirm.type].description : ""}
        confirmText={actionConfirm ? actionMeta[actionConfirm.type].confirmText : "تایید"}
        variant={actionConfirm ? actionMeta[actionConfirm.type].variant : "warning"}
        loading={actionLoading}
      />
    </div>
  );
}
