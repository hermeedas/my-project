"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, Search, Lock, Check, Save, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { Drawer } from "@/components/ui/Drawer";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

interface PermissionItem {
  id: string;
  key: string;
  name: string;
  module: string;
  description: string | null;
}

interface Role {
  id: string;
  key: string;
  name: string;
  permissionKeys: string[];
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

const moduleColors: Record<string, string> = {
  users: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  specialists: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  finance: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  requests: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  support: "bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  system: "bg-zinc-800 text-zinc-400 border-zinc-700",
  staff: "bg-red-500/10 text-red-400 border-red-500/20",
};

export default function PermissionsPage() {
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [assignTarget, setAssignTarget] = useState<PermissionItem | null>(null);
  const [checkedRoles, setCheckedRoles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/admin/permissions").then((r) => r.json()),
      fetch("/api/admin/roles").then((r) => r.json()),
    ])
      .then(([permsRes, rolesRes]) => {
        if (permsRes.success) setPermissions(permsRes.data.permissions);
        if (rolesRes.success) setRoles(rolesRes.data);
      })
      .finally(() => setLoading(false));
  }, []);

  const modules = Array.from(new Set(permissions.map((p) => p.module)));

  const filtered = permissions.filter((p) => {
    if (moduleFilter && p.module !== moduleFilter) return false;
    if (search && !p.name.includes(search) && !p.key.includes(search) && !(p.description || "").includes(search)) return false;
    return true;
  });

  const grouped = filtered.reduce<Record<string, PermissionItem[]>>((acc, p) => {
    (acc[p.module] ||= []).push(p);
    return acc;
  }, {});

  const openAssign = (perm: PermissionItem) => {
    playClickTick();
    setAssignTarget(perm);
    setCheckedRoles(roles.filter((r) => r.permissionKeys.includes(perm.key)).map((r) => r.id));
  };

  const toggleRole = (roleId: string) => {
    playClickTick();
    setCheckedRoles((prev) => (prev.includes(roleId) ? prev.filter((r) => r !== roleId) : [...prev, roleId]));
  };

  const saveAssign = async () => {
    if (!assignTarget) return;
    setSaving(true);
    playClickTick();
    try {
      await Promise.all(
        roles.map((role) => {
          const hasPerm = role.permissionKeys.includes(assignTarget.key);
          const shouldHave = checkedRoles.includes(role.id);
          if (hasPerm === shouldHave) return Promise.resolve();

          const nextKeys = shouldHave
            ? [...role.permissionKeys, assignTarget.key]
            : role.permissionKeys.filter((k) => k !== assignTarget.key);

          return fetch(`/api/admin/roles/${role.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ permissionKeys: nextKeys }),
          });
        })
      );

      const rolesRes = await fetch("/api/admin/roles").then((r) => r.json());
      if (rolesRes.success) setRoles(rolesRes.data);

      playSuccessChime();
      showToast("success", "تخصیص مجوز به نقش‌ها با موفقیت ذخیره شد");
      setAssignTarget(null);
    } catch {
      showToast("error", "خطا در ذخیره تخصیص");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700">|</span>
            <h1 className="font-bold text-sm text-white">مدیریت سطوح دسترسی و مجوزهای RBAC</h1>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4">
          <Input placeholder="جستجوی مجوز و دسترسی..." value={search} onChange={(e) => setSearch(e.target.value)} icon={<Search size={15} />} className="bg-zinc-950" />
          <SearchPicker
            options={modules.map((m) => ({ id: m, label: moduleLabels[m] || m }))}
            value={moduleFilter}
            onChange={(opt) => setModuleFilter(opt?.id || "")}
            placeholder="فیلتر بر اساس ماژول سیستمی..."
          />
        </div>

        {loading ? (
          <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-3xl bg-zinc-900/60" />)}</div>
        ) : Object.keys(grouped).length === 0 ? (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-8 text-center">
            <EmptyState icon={<Lock size={40} className="text-zinc-600" />} title="مجوزی یافت نشد" description="فیلترها را تغییر دهید" />
          </div>
        ) : (
          <div className="space-y-6">
            {Object.entries(grouped).map(([module, perms]) => (
              <section key={module} className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className={`w-8 h-8 rounded-xl flex items-center justify-center border ${moduleColors[module] || "bg-zinc-800 text-zinc-400"}`}>
                    <Lock size={15} />
                  </div>
                  <h2 className="font-bold text-sm text-white">{moduleLabels[module] || module}</h2>
                  <Badge variant="default" size="sm">{perms.length.toLocaleString("fa-IR")} مجوز</Badge>
                </div>

                <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-hidden shadow-xl">
                  {perms.map((perm, i) => {
                    const assigned = roles.filter((r) => r.permissionKeys.includes(perm.key));
                    return (
                      <div
                        key={perm.id}
                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 ${
                          i < perms.length - 1 ? "border-b border-zinc-800/60" : ""
                        } hover:bg-zinc-900/80 transition-colors`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-xs sm:text-sm text-white">{perm.name}</div>
                          <div className="text-[10px] text-zinc-400 mt-0.5" dir="ltr">{perm.key}</div>
                          {perm.description && <p className="text-xs text-zinc-400 mt-1">{perm.description}</p>}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap shrink-0">
                          <div className="flex flex-wrap gap-1">
                            {assigned.length === 0 ? (
                              <Badge variant="warning" size="sm">بدون نقش</Badge>
                            ) : (
                              assigned.slice(0, 3).map((r) => (
                                <Badge key={r.id} variant="info" size="sm">{r.name}</Badge>
                              ))
                            )}
                            {assigned.length > 3 && <Badge variant="info" size="sm">+{(assigned.length - 3).toLocaleString("fa-IR")}</Badge>}
                          </div>
                          <Button variant="outline" size="sm" className="text-xs border-zinc-800" onClick={() => openAssign(perm)}>
                            تخصیص به نقش‌ها
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      {/* Assign drawer */}
      <Drawer open={Boolean(assignTarget)} onClose={() => setAssignTarget(null)} title={assignTarget ? `تخصیص «${assignTarget.name}» به نقش‌ها` : ""} side="left">
        {assignTarget && (
          <div className="space-y-4 text-xs">
            <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
              <div className="font-bold text-xs text-white">{assignTarget.name}</div>
              <div className="text-[10px] text-zinc-500 mt-0.5" dir="ltr">{assignTarget.key}</div>
            </div>

            <div className="space-y-1.5">
              {roles.map((role) => {
                const checked = checkedRoles.includes(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => toggleRole(role.id)}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl border text-right transition-all cursor-pointer ${
                      checked ? "border-blue-500/60 bg-blue-500/10 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${checked ? "border-blue-500 bg-blue-500" : "border-zinc-700"}`}>
                      {checked && <Check size={11} className="text-white" />}
                    </span>
                    <span className="text-xs font-medium">{role.name}</span>
                  </button>
                );
              })}
            </div>

            <Button className="w-full bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl py-3" onClick={saveAssign} loading={saving}>
              <Save size={14} className="ml-1" />
              ذخیره تخصیص
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
