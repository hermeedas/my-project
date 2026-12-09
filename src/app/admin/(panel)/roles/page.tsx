"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, Pencil, Plus, Shield, ShieldCheck, Trash2, User, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Drawer } from "@/components/ui/Drawer";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  permissionKeys: string[];
}

interface PermissionItem {
  id: string;
  key: string;
  name: string;
  module: string;
  description: string;
}

const moduleLabels: Record<string, string> = {
  users: "کاربران",
  specialists: "متخصصین",
  finance: "مالی و تسویه",
  requests: "درخواست‌ها",
  support: "پشتیبانی",
  system: "سیستم",
  staff: "کاربران داخلی",
};

export default function RolesPage() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "copy">("create");
  const [sourceRole, setSourceRole] = useState<Role | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const [editTarget, setEditTarget] = useState<Role | null>(null);
  const [editKeys, setEditKeys] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Role | null>(null);
  const [membersRole, setMembersRole] = useState<Role | null>(null);
  const [members, setMembers] = useState<Array<{ id: string; firstName: string; lastName: string; phone: string; status: string }>>([]);
  const [membersLoading, setMembersLoading] = useState(false);

  const openMembers = async (role: Role) => {
    setMembersRole(role);
    setMembersLoading(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/roles/${role.id}/users`);
      const data = await res.json();
      if (data.success) setMembers(data.data.members);
    } finally {
      setMembersLoading(false);
    }
  };

  const fetchRolesData = async () => {
    const [rolesRes, permsRes] = await Promise.all([
      fetch("/api/admin/roles").then((r) => r.json()),
      fetch("/api/admin/permissions").then((r) => r.json()),
    ]);
    return { rolesRes, permsRes };
  };

  const load = async () => {
    setLoading(true);
    try {
      const { rolesRes, permsRes } = await fetchRolesData();
      if (rolesRes.success) setRoles(rolesRes.data);
      if (permsRes.success) setPermissions(permsRes.data.permissions);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchRolesData()
      .then(({ rolesRes, permsRes }) => {
        if (!active) return;
        if (rolesRes.success) setRoles(rolesRes.data);
        if (permsRes.success) setPermissions(permsRes.data.permissions);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleEditKey = (key: string) => {
    playClickTick();
    setEditKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const submitCreate = async () => {
    if (!name.trim()) {
      showToast("error", "نام نقش الزامی است");
      return;
    }
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          description,
          sourceRoleId: modalMode === "copy" ? sourceRole?.id : null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "نقش با موفقیت ایجاد شد");
        setModalOpen(false);
        setName("");
        setDescription("");
        setSourceRole(null);
        load();
      } else {
        showToast("error", data.message || "خطا در ایجاد نقش");
      }
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/roles/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissionKeys: editKeys }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "مجوزهای نقش ذخیره شدند");
        setEditTarget(null);
        load();
      } else {
        showToast("error", data.message || "خطا در ذخیره مجوزها");
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/roles/${deleteTarget.id}`, { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        showToast("success", data.message || "نقش حذف شد");
        setDeleteTarget(null);
        load();
      } else {
        showToast("error", data.message || "خطا در حذف نقش");
      }
    } finally {
      setSaving(false);
    }
  };

  const groupedPermissions = permissions.reduce<Record<string, PermissionItem[]>>((acc, p) => {
    (acc[p.module] ||= []).push(p);
    return acc;
  }, {});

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
            <h1 className="font-bold text-sm text-white">مدیریت نقش‌های سیستمی و کارمندان</h1>
          </div>
          <Button size="sm" onClick={() => { setModalMode("create"); setModalOpen(true); }} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
            <Plus size={14} className="ml-1" />
            نقش جدید
          </Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex-1 w-full space-y-6">
        {loading ? (
          <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-3xl bg-zinc-900/60" />)}</div>
        ) : roles.length === 0 ? (
          <EmptyState icon={<Shield size={40} className="text-zinc-600" />} title="نقشی ثبت نشده است" action={<Button onClick={() => { setModalMode("create"); setModalOpen(true); }}>ایجاد نقش</Button>} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {roles.map((role) => (
              <div key={role.id} className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 hover:border-blue-500/40 transition-all card-lift">
                <div className="flex items-start justify-between gap-4 mb-3">
                  <div className="flex items-start gap-3.5">
                    <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${role.isSystem ? "bg-blue-500/10 border-blue-500/20 text-blue-400" : "bg-purple-500/10 border-purple-500/20 text-purple-400"}`}>
                      <ShieldCheck size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-sm text-white">{role.name}</h3>
                        <Badge variant={role.isSystem ? "info" : "default"} size="sm">
                          {role.isSystem ? "سیستمی" : "سفارشی"}
                        </Badge>
                        {!role.isActive && <Badge variant="danger" size="sm">غیرفعال</Badge>}
                      </div>
                      {role.description && <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{role.description}</p>}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-zinc-400 mb-3">
                  {role.permissionKeys.length.toLocaleString("fa-IR")} مجوز دسترسی فعال
                </div>

                <div className="flex flex-wrap gap-1.5 mb-5">
                  {role.permissionKeys.slice(0, 5).map((k) => (
                    <Badge key={k} variant="default" size="sm">{k}</Badge>
                  ))}
                  {role.permissionKeys.length > 5 && (
                    <Badge variant="default" size="sm">+{(role.permissionKeys.length - 5).toLocaleString("fa-IR")} مورد دیگر</Badge>
                  )}
                </div>

                <div className="flex gap-2 pt-4 border-t border-zinc-800/80 flex-wrap">
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs border-zinc-800"
                    onClick={() => { setEditTarget(role); setEditKeys(role.permissionKeys); }}
                  >
                    <Pencil size={13} className="ml-1" />
                    ویرایش دسترسی‌ها
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs border-zinc-800"
                    onClick={() => { setModalMode("copy"); setSourceRole(role); setName(`${role.name} (کپی)`); setModalOpen(true); }}
                  >
                    <Copy size={13} className="ml-1" />
                    کپی نقش
                  </Button>
                  <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => openMembers(role)}>
                    <Users size={13} className="ml-1" />
                    کاربران دارای این نقش
                  </Button>
                  {!role.isSystem && (
                    <Button variant="danger" size="sm" className="text-xs" onClick={() => setDeleteTarget(role)}>
                      <Trash2 size={13} className="ml-1" />
                      حذف
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Create / Copy modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={modalMode === "copy" ? `کپی از «${sourceRole?.name}»` : "ایجاد نقش کاربری جدید"}>
        <div className="space-y-4 py-2 text-xs">
          <Input label="نام نقش" value={name} onChange={(e) => setName(e.target.value)} required className="bg-zinc-950" />
          <Textarea label="شرح وظایف و مسئولیت‌ها" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="bg-zinc-950" />
          <div className="flex gap-2 pt-2">
            <Button className="flex-1 bg-blue-600 hover:bg-blue-500 font-bold rounded-xl text-xs" onClick={submitCreate} loading={saving}>ایجاد نقش</Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setModalOpen(false)}>انصراف</Button>
          </div>
        </div>
      </Modal>

      {/* Edit permissions drawer */}
      <Drawer open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={editTarget ? `تنظیم دسترسی‌های «${editTarget.name}»` : ""} side="left" size="lg">
        {editTarget && (
          <div className="space-y-5 text-xs">
            <p className="text-xs text-zinc-400">
              {editKeys.length.toLocaleString("fa-IR")} دسترسی انتخاب شده است
            </p>
            {Object.entries(groupedPermissions).map(([module, perms]) => (
              <div key={module} className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-4">
                <h4 className="font-bold text-xs text-blue-400 mb-3">{moduleLabels[module] || module}</h4>
                <div className="space-y-1.5">
                  {perms.map((p) => {
                    const checked = editKeys.includes(p.key);
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => toggleEditKey(p.key)}
                        className={`w-full flex items-center gap-3 p-3 rounded-xl border text-right transition-all cursor-pointer ${
                          checked ? "border-blue-500/60 bg-blue-500/10 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                        }`}
                      >
                        <span className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${checked ? "border-blue-500 bg-blue-500" : "border-zinc-700"}`}>
                          {checked && <Check size={11} className="text-white" />}
                        </span>
                        <span className="flex-1">
                          <span className="block text-xs font-bold">{p.name}</span>
                          <span className="block text-[10px] text-zinc-500 mt-0.5">{p.description || p.key}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <Button className="w-full bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl py-3" onClick={saveEdit} loading={saving}>ذخیره تغییرات دسترسی</Button>
          </div>
        )}
      </Drawer>

      {/* Members of a role */}
      <Drawer
        open={Boolean(membersRole)}
        onClose={() => setMembersRole(null)}
        title={membersRole ? `کاربران دارای نقش «${membersRole.name}»` : ""}
        side="left"
      >
        {membersLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16 w-full rounded-2xl bg-zinc-900/60" />)}
          </div>
        ) : members.length === 0 ? (
          <EmptyState icon={<User size={40} className="text-zinc-600" />} title="کاربری با این نقش ثبت نشده است" />
        ) : (
          <div className="space-y-2 text-xs">
            {members.map((m) => (
              <div key={m.id} className="flex items-center gap-3 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-3">
                <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-400 flex items-center justify-center text-xs font-bold shrink-0">
                  {m.firstName?.[0] || "ک"}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-white truncate">{m.firstName} {m.lastName}</div>
                  <div className="text-[10px] text-zinc-400 mt-0.5" dir="ltr">{m.phone}</div>
                </div>
                <Badge variant={m.status === "active" ? "success" : "default"} size="sm">
                  {m.status === "active" ? "فعال" : "غیرفعال"}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title={`حذف نقش «${deleteTarget?.name}»؟`}
        description="این عملیات غیرقابل بازگشت است و دسترسی کاربران مرتبط لغو خواهد شد."
        confirmText="حذف قطعی نقش"
        variant="danger"
        loading={saving}
      />
    </div>
  );
}
