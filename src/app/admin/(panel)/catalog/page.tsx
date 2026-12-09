"use client";

// ─── ADMIN CATALOG PANEL ────────────────────────────────────────────────────
// DB-backed management of the platform catalog: categories, subcategories,
// specialties (services) and their MANDATORY risk decisions, plus the queue of
// legacy free-text specialist skills that the deterministic migration could
// not map.
//
// Every number on this page comes from /api/admin/catalog (guarded by
// admin.services.manage). taxonomy.ts is not read here — this panel manages
// what is actually in the database.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Layers,
  Plus,
  Search,
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Loader2,
  Check,
  X,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { matchesQuery } from "@/core/utils/persianSearch";

type Risk = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;

interface Specialty {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  claims: number;
  risk: Risk;
  requiresLicense: boolean;
  riskSource: "override" | "taxonomy" | "none";
  reasonFa: string | null;
}
interface Subcategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  isActive: boolean;
  specialties: Specialty[];
}
interface Category {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  isActive: boolean;
  subcategories: Subcategory[];
}
interface Totals {
  categories: number;
  specialties: number;
  activeSpecialties: number;
  licensedSpecialties: number;
  unclassifiedSpecialties: number;
  unmappedSkills: number;
}
interface UnmappedItem {
  id: string;
  specialistId: string;
  rawSkill: string;
  status: string;
  mappedServiceId: string | null;
  reviewNote: string | null;
  createdAt: string;
  specialistName: string;
}

const RISK_STYLE: Record<string, string> = {
  LOW: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10",
  MEDIUM: "text-amber-400 border-amber-500/30 bg-amber-500/10",
  HIGH: "text-orange-400 border-orange-500/30 bg-orange-500/10",
  CRITICAL: "text-red-400 border-red-500/30 bg-red-500/10",
};
const RISK_LABEL: Record<string, string> = {
  LOW: "کم‌ریسک",
  MEDIUM: "متوسط",
  HIGH: "پرریسک",
  CRITICAL: "مجوزی",
};
const RISK_OPTIONS: Risk[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function RiskBadge({ risk }: { risk: Risk }) {
  if (!risk) return <span className="text-[9px] px-2 py-0.5 rounded-full border border-zinc-700 text-zinc-500">بدون ریسک</span>;
  return <span className={`text-[9px] px-2 py-0.5 rounded-full border ${RISK_STYLE[risk]}`}>{RISK_LABEL[risk] ?? risk}</span>;
}

export default function AdminCatalogPage() {
  const [tab, setTab] = useState<"catalog" | "unmapped">("catalog");
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string>("");
  const [expandedSub, setExpandedSub] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  // Modals / inline forms
  const [newCategory, setNewCategory] = useState<{ parentId: string | null; name: string; slug: string; icon: string } | null>(null);
  const [newService, setNewService] = useState<{ subcategoryId: string; name: string; slug: string; riskLevel: string; requiresLicense: boolean; reasonFa: string } | null>(null);
  const [riskEdit, setRiskEdit] = useState<{ service: Specialty; riskLevel: string; requiresLicense: boolean; reasonFa: string } | null>(null);

  // Unmapped queue
  const [unmapped, setUnmapped] = useState<UnmappedItem[]>([]);
  const [unmappedLoading, setUnmappedLoading] = useState(false);
  const [discardNote, setDiscardNote] = useState<Record<string, string>>({});
  const [mapTarget, setMapTarget] = useState<Record<string, string>>({});

  const load = () => {
    fetch("/api/admin/catalog", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!d?.success) {
          showToast("error", d?.message || "دریافت کاتالوگ ناموفق بود");
          return;
        }
        const cats = (d.data.categories ?? []) as Category[];
        setCategories(cats);
        setTotals(d.data.totals ?? null);
        setActiveCategoryId((prev) => prev || cats[0]?.id || "");
      })
      .catch(() => showToast("error", "خطا در ارتباط با سرور"))
      .finally(() => setLoading(false));
  };

  const loadUnmapped = () => {
    setUnmappedLoading(true);
    fetch("/api/admin/catalog/unmapped?status=unmapped", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setUnmapped(d.data.items ?? []);
      })
      .catch(() => showToast("error", "خطا در دریافت صف تطبیق‌نیافته‌ها"))
      .finally(() => setUnmappedLoading(false));
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/catalog", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (!d?.success) {
          showToast("error", d?.message || "دریافت کاتالوگ ناموفق بود");
          return;
        }
        const cats = (d.data.categories ?? []) as Category[];
        setCategories(cats);
        setTotals(d.data.totals ?? null);
        setActiveCategoryId((prev) => prev || cats[0]?.id || "");
      })
      .catch(() => !cancelled && showToast("error", "خطا در ارتباط با سرور"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (tab !== "unmapped") return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) setUnmappedLoading(true);
    });
    fetch("/api/admin/catalog/unmapped?status=unmapped", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.success) setUnmapped(d.data.items ?? []);
      })
      .catch(() => !cancelled && showToast("error", "خطا در دریافت صف تطبیق‌نیافته‌ها"))
      .finally(() => !cancelled && setUnmappedLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const activeCategory = categories.find((c) => c.id === activeCategoryId) ?? null;

  const visibleSubcategories = useMemo(() => {
    if (!activeCategory) return [];
    const q = query.trim();
    if (!q) {
      return activeCategory.subcategories.map((s) => ({
        ...s,
        specialties: s.specialties,
      }));
    }
    return activeCategory.subcategories
      .map((s) => ({
        ...s,
        specialties: s.specialties.filter((sp) => matchesQuery(sp.name, q) || matchesQuery(sp.slug, q)),
      }))
      .filter((s) => s.specialties.length > 0 || matchesQuery(s.name, q));
  }, [activeCategory, query]);

  // All active services, flat with breadcrumbs — used by the unmapped "map to" picker.
  const flatSpecialties = useMemo(
    () =>
      categories.flatMap((c) =>
        c.subcategories.flatMap((s) =>
          s.specialties
            .filter((sp) => sp.isActive)
            .map((sp) => ({ id: sp.id, label: `${c.name} ← ${s.name} ← ${sp.name}` }))
        )
      ),
    [categories]
  );

  const patchCategory = async (id: string, patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/catalog/categories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(patch),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return showToast("error", d?.message || "خطا در به‌روزرسانی دسته");
      showToast("success", d?.message || "دسته به‌روزرسانی شد");
      load();
    } finally {
      setBusy(false);
    }
  };

  const patchService = async (id: string, patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/catalog/services/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(patch),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return showToast("error", d?.message || "خطا در به‌روزرسانی خدمت");
      showToast("success", d?.message || "خدمت به‌روزرسانی شد");
      load();
    } finally {
      setBusy(false);
    }
  };

  const createCategory = async () => {
    if (!newCategory) return;
    const { parentId, name, slug, icon } = newCategory;
    if (!name.trim() || !slug.trim()) return showToast("error", "نام و شناسه الزامی است");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/catalog/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name: name.trim(), slug: slug.trim().toLowerCase(), parentId, icon: icon.trim() || undefined }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return showToast("error", d?.message || "ثبت دسته ناموفق بود");
      showToast("success", d?.message || "دسته ثبت شد");
      setNewCategory(null);
      load();
    } finally {
      setBusy(false);
    }
  };

  const createService = async () => {
    if (!newService) return;
    const { subcategoryId, name, slug, riskLevel, requiresLicense, reasonFa } = newService;
    if (!name.trim() || !slug.trim()) return showToast("error", "نام و شناسه الزامی است");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/catalog/services", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          subcategoryId,
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
          riskLevel,
          requiresLicense,
          reasonFa: reasonFa.trim(),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return showToast("error", d?.message || "ثبت خدمت ناموفق بود");
      showToast("success", d?.message || "خدمت ثبت شد");
      setNewService(null);
      load();
    } finally {
      setBusy(false);
    }
  };

  const saveRisk = async () => {
    if (!riskEdit) return;
    await patchService(riskEdit.service.id, {
      riskLevel: riskEdit.riskLevel,
      requiresLicense: riskEdit.requiresLicense,
      reasonFa: riskEdit.reasonFa.trim(),
    });
    setRiskEdit(null);
  };

  const resolveUnmapped = async (item: UnmappedItem, action: "map" | "discard") => {
    const body: Record<string, unknown> = {
      action,
      note: (discardNote[item.id] ?? "").trim() || undefined,
    };
    if (action === "map") {
      const serviceId = mapTarget[item.id];
      if (!serviceId) return showToast("error", "ابتدا خدمت رسمی مقصد را انتخاب کنید");
      body.serviceId = serviceId;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/catalog/unmapped/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return showToast("error", d?.message || "ثبت تصمیم ناموفق بود");
      showToast("success", d?.message || "ثبت شد");
      setUnmapped((prev) => prev.filter((x) => x.id !== item.id));
      setTotals((prev) => (prev ? { ...prev, unmappedSkills: Math.max(0, prev.unmappedSkills - 1) } : prev));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/admin/dashboard" className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors shrink-0">
              <ArrowRight size={16} />
              <span>پنل مدیریت</span>
            </Link>
            <span className="text-zinc-700 hidden sm:inline">|</span>
            <h1 className="font-bold text-sm text-white truncate">مدیریت کاتالوگ خدمات (دیتابیس)</h1>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={busy || loading}
            className="flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-white border border-zinc-800 rounded-xl px-3 py-1.5"
            aria-label="به‌روزرسانی"
          >
            <RefreshCw size={13} className={busy || loading ? "animate-spin" : ""} />
            <span className="hidden sm:inline">به‌روزرسانی</span>
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex-1 w-full space-y-5">
        {/* ── Totals strip ── */}
        {totals && (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {[
              { label: "دسته‌ها", value: totals.categories },
              { label: "کل تخصص‌ها", value: totals.specialties },
              { label: "فعال", value: totals.activeSpecialties },
              { label: "مجوزی/CRITICAL", value: totals.licensedSpecialties },
              { label: "بدون طبقه‌بندی ریسک", value: totals.unclassifiedSpecialties, warn: totals.unclassifiedSpecialties > 0 },
              { label: "مهارت تطبیق‌نیافته", value: totals.unmappedSkills, warn: totals.unmappedSkills > 0 },
            ].map((s) => (
              <div
                key={s.label}
                className={`rounded-2xl border px-2 py-3 text-center ${
                  s.warn ? "border-amber-500/40 bg-amber-500/5" : "border-zinc-800 bg-zinc-900/60"
                }`}
              >
                <div className={`text-lg font-bold ${s.warn ? "text-amber-400" : "text-white"}`}>
                  {s.value.toLocaleString("fa-IR")}
                </div>
                <div className="text-[9px] text-zinc-500">{s.label}</div>
              </div>
            ))}
          </div>
        )}

        {/* ── Tabs ── */}
        <div className="flex items-center gap-2">
          {([
            { id: "catalog", label: "کاتالوگ دسته‌ها و تخصص‌ها" },
            { id: "unmapped", label: `صف مهارت‌های تطبیق‌نیافته${totals?.unmappedSkills ? ` (${totals.unmappedSkills})` : ""}` },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-xl px-4 py-2 text-[11px] font-bold transition-colors border ${
                tab === t.id ? "border-blue-500/60 bg-blue-600/20 text-blue-200" : "border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "catalog" && (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
            {/* ── Category sidebar ── */}
            <aside className="lg:col-span-1">
              <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-3 sticky top-24 max-h-[calc(100vh-9rem)] overflow-y-auto space-y-1">
                <div className="flex items-center justify-between px-2 pb-2">
                  <span className="text-[11px] font-bold text-zinc-400">دسته‌ها</span>
                  <button
                    type="button"
                    onClick={() => setNewCategory({ parentId: null, name: "", slug: "", icon: "" })}
                    className="text-[10px] flex items-center gap-1 text-blue-300 hover:text-blue-200"
                  >
                    <Plus size={12} /> دسته جدید
                  </button>
                </div>
                {loading && <div className="flex items-center justify-center py-8"><Loader2 className="animate-spin text-zinc-600" /></div>}
                {!loading &&
                  categories.map((cat) => {
                    const count = cat.subcategories.reduce((sum, s) => sum + s.specialties.length, 0);
                    const isActive = cat.id === activeCategoryId;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setActiveCategoryId(cat.id)}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-2xl text-[11px] font-bold text-right transition-colors ${
                          isActive ? "bg-blue-600 text-white" : "text-zinc-400 hover:text-white hover:bg-zinc-900"
                        } ${!cat.isActive ? "opacity-50" : ""}`}
                      >
                        <span className="text-base shrink-0">{cat.icon ?? "🗂️"}</span>
                        <span className="flex-1 truncate">{cat.name}</span>
                        <span className="text-[9px] opacity-70">{count.toLocaleString("fa-IR")}</span>
                      </button>
                    );
                  })}
              </div>
            </aside>

            {/* ── Subcategories + specialties ── */}
            <main className="lg:col-span-3 space-y-4">
              {/* New category form */}
              {newCategory && (
                <div className="bg-zinc-900/80 border border-blue-500/30 rounded-3xl p-5 space-y-3">
                  <p className="text-xs font-bold text-blue-300">{newCategory.parentId ? "زیردستهٔ جدید" : "دستهٔ اصلی جدید"}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input placeholder="نام فارسی" value={newCategory.name} onChange={(e) => setNewCategory({ ...newCategory, name: e.target.value })} />
                    <Input placeholder="slug انگلیسی (مثل plumbing)" dir="ltr" className="text-left" value={newCategory.slug} onChange={(e) => setNewCategory({ ...newCategory, slug: e.target.value })} />
                    <Input placeholder="آیکون (اختیاری، مثل 🔧)" value={newCategory.icon} onChange={(e) => setNewCategory({ ...newCategory, icon: e.target.value })} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" loading={busy} onClick={createCategory} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl"><Check size={13} className="ml-1" />ثبت</Button>
                    <Button size="sm" variant="outline" onClick={() => setNewCategory(null)} className="text-xs rounded-xl">انصراف</Button>
                  </div>
                </div>
              )}

              {activeCategory && (
                <>
                  {/* Category header actions */}
                  <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-3xl">{activeCategory.icon ?? "🗂️"}</span>
                      <div className="min-w-0">
                        <h2 className="font-bold text-white truncate">{activeCategory.name}</h2>
                        <p className="text-[10px] text-zinc-500 font-mono" dir="ltr">{activeCategory.slug}</p>
                      </div>
                      {!activeCategory.isActive && <Badge variant="warning" size="sm">غیرفعال</Badge>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => setNewCategory({ parentId: activeCategory.id, name: "", slug: "", icon: "" })} className="text-[11px] rounded-xl">
                        <Plus size={13} className="ml-1" />زیردسته جدید
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => patchCategory(activeCategory.id, { isActive: !activeCategory.isActive })}
                        className="text-[11px] rounded-xl"
                      >
                        {activeCategory.isActive ? "غیرفعال‌سازی دسته" : "فعال‌سازی دسته"}
                      </Button>
                    </div>
                  </div>

                  {/* Search within category */}
                  <div className="relative max-w-sm">
                    <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="جستجوی تخصص در این دسته..."
                      aria-label="جستجوی تخصص"
                      className="ps-9"
                    />
                  </div>

                  {/* Subcategory cards */}
                  {visibleSubcategories.length === 0 && !loading && (
                    <p className="text-xs text-zinc-500 px-2 py-6 text-center">زیردسته‌ای مطابق جستجو یافت نشد.</p>
                  )}
                  {visibleSubcategories.map((sub) => {
                    const open = expandedSub === sub.id || Boolean(query.trim());
                    return (
                      <div key={sub.id} className={`bg-zinc-900/60 border rounded-3xl overflow-hidden ${sub.isActive ? "border-zinc-800/80" : "border-amber-900/50"}`}>
                        <div className="flex items-center justify-between gap-2 px-5 py-4">
                          <button type="button" onClick={() => setExpandedSub(open ? null : sub.id)} className="flex items-center gap-3 min-w-0 text-right flex-1">
                            <Layers size={16} className="text-zinc-500 shrink-0" />
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-zinc-100">{sub.icon ? `${sub.icon} ` : ""}{sub.name}</span>
                              <span className="block text-[9px] text-zinc-500 font-mono" dir="ltr">{sub.slug}</span>
                            </div>
                            <Badge variant="info" size="sm" className="ms-2">{sub.specialties.length.toLocaleString("fa-IR")} تخصص</Badge>
                            {!sub.isActive && <Badge variant="warning" size="sm">غیرفعال</Badge>}
                            <span className="ms-auto text-zinc-600">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setNewService({ subcategoryId: sub.id, name: "", slug: "", riskLevel: "LOW", requiresLicense: false, reasonFa: "" })}
                              className="text-[10px] rounded-xl px-2"
                              title="تخصص جدید"
                            >
                              <Plus size={12} />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => patchCategory(sub.id, { isActive: !sub.isActive })}
                              className="text-[10px] rounded-xl px-2"
                              title={sub.isActive ? "غیرفعال‌سازی زیردسته" : "فعال‌سازی زیردسته"}
                            >
                              {sub.isActive ? <X size={12} /> : <Check size={12} />}
                            </Button>
                          </div>
                        </div>

                        {open && (
                          <div className="border-t border-zinc-800/80 divide-y divide-zinc-800/60">
                            {/* New service inline form */}
                            {newService?.subcategoryId === sub.id && (
                              <div className="p-4 bg-blue-500/5 space-y-2">
                                <p className="text-[10px] font-bold text-blue-300">تخصص جدید — سطح ریسک الزامی است</p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <Input placeholder="نام تخصص (فارسی)" value={newService.name} onChange={(e) => setNewService({ ...newService, name: e.target.value })} />
                                  <Input placeholder="service slug (مثل ac_repair)" dir="ltr" className="text-left" value={newService.slug} onChange={(e) => setNewService({ ...newService, slug: e.target.value })} />
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  <select
                                    value={newService.riskLevel}
                                    onChange={(e) => setNewService({ ...newService, riskLevel: e.target.value, requiresLicense: e.target.value === "CRITICAL" ? newService.requiresLicense : false })}
                                    aria-label="سطح ریسک"
                                    className="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-blue-500"
                                  >
                                    {RISK_OPTIONS.map((r) => <option key={r} value={r!}>{RISK_LABEL[r!]} ({r})</option>)}
                                  </select>
                                  <label className="flex items-center gap-2 text-[11px] text-zinc-300 select-none">
                                    <input type="checkbox" aria-label="نیازمند مجوز قانونی" className="accent-blue-600" checked={newService.requiresLicense} onChange={(e) => setNewService({ ...newService, requiresLicense: e.target.checked, riskLevel: e.target.checked ? "CRITICAL" : newService.riskLevel })} />
                                    نیازمند مجوز قانونی
                                  </label>
                                  <Input placeholder="دلیل سطح ریسک (الزامی)" value={newService.reasonFa} onChange={(e) => setNewService({ ...newService, reasonFa: e.target.value })} />
                                </div>
                                <div className="flex items-center gap-2">
                                  <Button size="sm" loading={busy} onClick={createService} className="bg-blue-600 hover:bg-blue-500 text-[11px] rounded-xl">ثبت تخصص</Button>
                                  <Button size="sm" variant="outline" onClick={() => setNewService(null)} className="text-[11px] rounded-xl">انصراف</Button>
                                </div>
                              </div>
                            )}

                            {sub.specialties.length === 0 && <p className="px-5 py-4 text-[11px] text-zinc-500">تخصصی ثبت نشده است.</p>}
                            {sub.specialties.map((sp) => (
                              <div key={sp.id} className="px-5 py-3 flex flex-wrap items-center gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className={`text-[11px] font-bold ${sp.isActive ? "text-zinc-100" : "text-zinc-600 line-through"}`}>{sp.name}</span>
                                    <RiskBadge risk={sp.risk} />
                                    {sp.requiresLicense && <ShieldCheck size={12} className="text-amber-400" aria-label="مجوزی" />}
                                    {sp.riskSource === "taxonomy" && <span className="text-[8px] text-zinc-600">(قاعدهٔ بذر)</span>}
                                    {sp.riskSource === "none" && <span className="text-[8px] text-red-400">(بدون طبقه‌بندی — در صف بررسی)</span>}
                                  </div>
                                  {sp.reasonFa && <p className="text-[9px] text-zinc-600 mt-0.5 truncate" title={sp.reasonFa}>{sp.reasonFa}</p>}
                                </div>
                                <div className="flex items-center gap-2 shrink-0 text-[9px] text-zinc-500">
                                  <span className="tabular-nums" title="تعداد متخصصین مدعی این تخصص">{sp.claims.toLocaleString("fa-IR")} متخصص</span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setRiskEdit({ service: sp, riskLevel: sp.risk ?? "LOW", requiresLicense: sp.requiresLicense, reasonFa: sp.reasonFa ?? "" })}
                                    className="rounded-lg border border-zinc-800 px-2 py-1 text-zinc-400 hover:text-white hover:border-zinc-700 flex items-center gap-1"
                                    title="ویرایش طبقه‌بندی ریسک"
                                  >
                                    <ShieldAlert size={11} />ریسک
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => patchService(sp.id, { isActive: !sp.isActive })}
                                    className={`rounded-lg border px-2 py-1 ${
                                      sp.isActive
                                        ? "border-zinc-800 text-zinc-400 hover:text-red-300 hover:border-red-800"
                                        : "border-emerald-800 text-emerald-400 hover:text-emerald-300"
                                    }`}
                                  >
                                    {sp.isActive ? "غیرفعال" : "فعال‌سازی"}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </main>
          </div>
        )}

        {/* ── Unmapped queue ── */}
        {tab === "unmapped" && (
          <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-bold text-white">مهارت‌های متنی متخصصین که به تخصص رسمی نگاشت نشده‌اند</h2>
                <p className="text-[10px] text-zinc-500 mt-0.5">هیچ‌کدام به‌طور خودکار تصمیم‌گیری نمی‌شوند؛ شما «نگاشت به خدمت رسمی» یا «رد» را ثبت می‌کنید. سابقه هرگز حذف نمی‌شود.</p>
              </div>
              <button type="button" onClick={loadUnmapped} className="text-[10px] text-zinc-400 hover:text-white flex items-center gap-1">
                <RefreshCw size={12} className={unmappedLoading ? "animate-spin" : ""} />تازه‌سازی
              </button>
            </div>
            {unmappedLoading ? (
              <div className="flex items-center justify-center py-12"><Loader2 className="animate-spin text-zinc-600" /></div>
            ) : unmapped.length === 0 ? (
              <p className="text-xs text-zinc-500 px-5 py-10 text-center">صف خالی است — همهٔ مهارت‌های متنی قدیمی تعیین تکلیف شده‌اند.</p>
            ) : (
              <div className="divide-y divide-zinc-800/70">
                {unmapped.map((item) => (
                  <div key={item.id} className="px-5 py-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                    <div className="md:col-span-3 min-w-0">
                      <p className="text-[11px] font-bold text-amber-300 truncate" title={item.rawSkill}>{item.rawSkill}</p>
                      <p className="text-[9px] text-zinc-500 mt-0.5">{item.specialistName} · {new Date(item.createdAt).toLocaleDateString("fa-IR")}</p>
                    </div>
                    <div className="md:col-span-4">
                      <select
                        value={mapTarget[item.id] ?? ""}
                        onChange={(e) => setMapTarget({ ...mapTarget, [item.id]: e.target.value })}
                        aria-label="خدمت رسمی مقصد"
                        className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-[10px] text-white outline-none focus:border-blue-500"
                      >
                        <option value="">انتخاب خدمت رسمی برای اتصال...</option>
                        {flatSpecialties.map((sp) => <option key={sp.id} value={sp.id}>{sp.label}</option>)}
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <Input
                        placeholder="یادداشت (اختیاری)"
                        value={discardNote[item.id] ?? ""}
                        onChange={(e) => setDiscardNote({ ...discardNote, [item.id]: e.target.value })}
                        className="text-[10px] py-2"
                      />
                    </div>
                    <div className="md:col-span-3 flex items-center gap-2">
                      <Button size="sm" disabled={busy} onClick={() => resolveUnmapped(item, "map")} className="bg-emerald-600 hover:bg-emerald-500 text-[10px] rounded-xl whitespace-nowrap">
                        اتصال به خدمت
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => resolveUnmapped(item, "discard")} className="text-[10px] rounded-xl whitespace-nowrap">
                        رد مورد
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Risk edit modal ── */}
      {riskEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="ویرایش طبقه‌بندی ریسک">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4">
            <div>
              <h3 className="font-bold text-sm text-white">طبقه‌بندی ریسک — {riskEdit.service.name}</h3>
              <p className="text-[10px] text-zinc-500 mt-1">تغییر سطح ریسک در «Override» ذخیره می‌شود و صلاحیت‌های ثبت‌شدهٔ قبلی بازنویسی نمی‌شوند؛ تصمیم جدید بر بررسی‌های بعدی اعمال می‌شود.</p>
            </div>
            <select
              value={riskEdit.riskLevel}
              onChange={(e) => setRiskEdit({ ...riskEdit, riskLevel: e.target.value, requiresLicense: e.target.value === "CRITICAL" ? riskEdit.requiresLicense : false })}
              aria-label="سطح ریسک"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-blue-500"
            >
              {RISK_OPTIONS.map((r) => <option key={r} value={r!}>{RISK_LABEL[r!]} ({r})</option>)}
            </select>
            <label className="flex items-center gap-2 text-[11px] text-zinc-300 select-none">
              <input type="checkbox" aria-label="نیازمند مجوز قانونی (الزاماً CRITICAL)" className="accent-blue-600" checked={riskEdit.requiresLicense} onChange={(e) => setRiskEdit({ ...riskEdit, requiresLicense: e.target.checked, riskLevel: e.target.checked ? "CRITICAL" : riskEdit.riskLevel })} />
              نیازمند مجوز قانونی (الزاماً CRITICAL)
            </label>
            <textarea
              value={riskEdit.reasonFa}
              onChange={(e) => setRiskEdit({ ...riskEdit, reasonFa: e.target.value })}
              rows={3}
              placeholder="دلیل طبقه‌بندی (الزامی)"
              aria-label="دلیل طبقه‌بندی ریسک"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-xs text-white outline-none focus:border-blue-500 resize-none"
            />
            <div className="flex items-center gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={() => setRiskEdit(null)} className="text-xs rounded-xl">انصراف</Button>
              <Button size="sm" loading={busy} disabled={riskEdit.reasonFa.trim().length < 4} onClick={saveRisk} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
                ذخیرهٔ تصمیم
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
