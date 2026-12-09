"use client";

// ─── SPECIALTY SELECTOR — structured, hierarchical, multi-select ────────────
// The ONLY way a specialist selects specialties (free-text skills are gone).
// دسته اصلی → زیر‌دسته → تخصص‌های ریز (multi-select, تگ‌وار)
//
// Data contract (both server-authoritative):
//   GET /api/catalog/active          — the selectable tree (service + subcategory
//                                       + category must ALL be active server-side)
//   GET/PUT /api/specialists/me/specialties — the caller's claim set
//
// The component never trusts local state as truth: after every PUT it reloads
// the selection from the server. Invalid/irrelevant selections are impossible —
// the server revalidates every id on each write (all-or-nothing).

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronLeft,
  Search,
  X,
  ShieldCheck,
  BadgeAlert,
  Plus,
  Loader2,
} from "lucide-react";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { matchesQuery } from "@/core/utils/persianSearch";

interface CatalogSpecialty {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  requiresLicense: boolean;
}
interface CatalogSubcategory {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  specialties: CatalogSpecialty[];
}
interface CatalogCategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  isActive: boolean;
  subcategories: CatalogSubcategory[];
}

export interface SelectedSpecialty {
  serviceId: string;
  serviceName: string;
  subcategoryName: string | null;
  categoryName: string | null;
  claimActive: boolean;
  serviceActive: boolean;
  risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  riskLabelFa: string | null;
  requiresLicense: boolean;
  qualificationStatus: string;
}

const RISK_STYLE: Record<string, string> = {
  LOW: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10",
  MEDIUM: "text-amber-400 border-amber-500/30 bg-amber-500/10",
  HIGH: "text-orange-400 border-orange-500/30 bg-orange-500/10",
  CRITICAL: "text-red-400 border-red-500/30 bg-red-500/10",
};
const RISK_LABEL: Record<string, string> = {
  LOW: "کم‌ریسک",
  MEDIUM: "ریسک متوسط",
  HIGH: "پرریسک",
  CRITICAL: "مجوزی",
};

export function SpecialtySelector({ onSaved }: { onSaved?: () => void }) {
  const [catalog, setCatalog] = useState<CatalogCategory[] | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [selected, setSelected] = useState<SelectedSpecialty[]>([]);
  const [loadingSelection, setLoadingSelection] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Drill-down state.
  const [activeCategory, setActiveCategory] = useState<string>("");
  const [activeSubcategory, setActiveSubcategory] = useState<string>("");
  const [search, setSearch] = useState("");

  const loadSelection = () => {
    fetch("/api/specialists/me/specialties", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setSelected(d.data.selected ?? []);
      })
      .catch(() => undefined)
      .finally(() => setLoadingSelection(false));
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog/active")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d?.success) setCatalog(d.data.categories ?? []);
        else setCatalogError(true);
      })
      .catch(() => !cancelled && setCatalogError(true));
    fetch("/api/specialists/me/specialties", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.success) setSelected(d.data.selected ?? []);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoadingSelection(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedActiveIds = useMemo(
    () => new Set(selected.filter((s) => s.claimActive).map((s) => s.serviceId)),
    [selected]
  );
  const selectedCount = selectedActiveIds.size;

  const category = catalog?.find((c) => c.id === activeCategory) ?? null;
  const subcategory = category?.subcategories.find((s) => s.id === activeSubcategory) ?? null;

  const filteredSpecialties = useMemo(() => {
    if (!subcategory) return [];
    const q = search.trim();
    if (!q) return subcategory.specialties;
    return subcategory.specialties.filter((s) => matchesQuery(s.name, q));
  }, [subcategory, search]);

  const persist = async (nextIds: string[]) => {
    setSaving(true);
    try {
      const res = await fetch("/api/specialists/me/specialties", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ serviceIds: nextIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast("error", data?.message || "ذخیره تخصص‌ها ناموفق بود");
        // The catalog may have changed under us — reload both sides.
        loadSelection();
        fetch("/api/catalog/active")
          .then((r) => r.json())
          .then((d) => d?.success && setCatalog(d.data.categories ?? []))
          .catch(() => undefined);
        return;
      }
      showToast("success", data?.message || "تخصص‌های شما ذخیره شد");
      loadSelection();
      onSaved?.();
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  const toggleSpecialty = (id: string) => {
    if (saving) return;
    const next = new Set(selectedActiveIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    void persist([...next]);
  };

  const removeSpecialty = (id: string) => toggleSpecialty(id);

  const activeClaims = selected.filter((s) => s.claimActive);
  const inactiveClaims = selected.filter((s) => !s.claimActive);

  return (
    <div className="space-y-4">
      {/* ── Current selection (chips) ─────────────────────────── */}
      {loadingSelection ? (
        <p className="text-[11px] text-zinc-500 flex items-center gap-2">
          <Loader2 size={12} className="animate-spin" /> در حال بارگذاری تخصص‌های شما...
        </p>
      ) : activeClaims.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 px-4 py-6 text-center">
          <p className="text-xs text-zinc-400">هنوز هیچ تخصصی انتخاب نکرده‌اید.</p>
          <p className="text-[11px] text-zinc-500 mt-1">از فهرست رسمی کاریکسو انتخاب کنید تا مشتریان مربوطه شما را پیدا کنند.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {activeClaims.map((s) => (
            <span
              key={s.serviceId}
              className="inline-flex items-center gap-2 ps-3 pe-1.5 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/25 text-blue-300 text-[11px] font-medium"
            >
              <span className="max-w-44 sm:max-w-none truncate">
                {s.serviceName}
                {s.categoryName ? <span className="text-blue-400/60"> · {s.categoryName}</span> : null}
              </span>
              {s.risk && (
                <span
                  className={`hidden sm:inline text-[9px] px-1.5 py-0.5 rounded-full border ${RISK_STYLE[s.risk] ?? ""}`}
                  title={s.riskLabelFa ?? s.risk ?? undefined}
                >
                  {RISK_LABEL[s.risk] ?? s.risk}
                </span>
              )}
              {s.requiresLicense && <ShieldCheck size={12} className="text-amber-400" aria-label="نیازمند مجوز" />}
              <button
                type="button"
                onClick={() => removeSpecialty(s.serviceId)}
                disabled={saving}
                aria-label={`حذف ${s.serviceName}`}
                className="w-6 h-6 rounded-full hover:bg-blue-500/20 flex items-center justify-center text-blue-300 hover:text-white transition-colors"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {inactiveClaims.length > 0 && (
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 px-4 py-2">
          <p className="text-[10px] text-amber-400/90 flex items-center gap-1.5">
            <BadgeAlert size={12} />
            {inactiveClaims.length} تخصص غیرفعال در فهرست ادمین (انتخاب‌شدهٔ قبلی شما):
            {" "}{inactiveClaims.slice(0, 4).map((s) => s.serviceName).join("، ")}
            {inactiveClaims.length > 4 ? "…" : ""} — امکان انتخاب دوباره ندارند؛ می‌توانید حذف کنید.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {inactiveClaims.map((s) => (
              <button
                key={s.serviceId}
                type="button"
                onClick={() => removeSpecialty(s.serviceId)}
                className="text-[10px] px-2 py-1 rounded-full border border-amber-500/30 text-amber-300 hover:bg-amber-500/10"
              >
                حذف {s.serviceName}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Picker toggle ─────────────────────────────────────── */}
      <button
        type="button"
        onClick={() => setPickerOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-xl border border-blue-600/40 bg-blue-600/10 px-4 py-2 text-[11px] font-bold text-blue-300 hover:bg-blue-600/20 transition-colors"
        aria-expanded={pickerOpen}
      >
        {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
        {pickerOpen ? "بستن فهرست" : `افزودن تخصص ${selectedCount > 0 ? `(${selectedCount} انتخاب‌شده)` : ""}`}
      </button>

      {/* ── Stepwise drill-down ───────────────────────────────── */}
      {pickerOpen && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 sm:p-4 space-y-3">
          {catalogError ? (
            <p className="text-[11px] text-red-400">بارگذاری فهرست خدمات ناموفق بود — صفحه را تازه کنید.</p>
          ) : !catalog ? (
            <p className="text-[11px] text-zinc-500 flex items-center gap-2"><Loader2 size={12} className="animate-spin" /> در حال بارگذاری فهرست رسمی...</p>
          ) : (
            <>
              {/* Breadcrumb */}
              <div className="flex items-center gap-2 text-[11px] text-zinc-400 flex-wrap">
                <button type="button" onClick={() => { setActiveCategory(""); setActiveSubcategory(""); setSearch(""); }} className="hover:text-white">
                  دسته‌بندی‌ها
                </button>
                {category && (
                  <>
                    <ChevronLeft size={12} />
                    <button type="button" onClick={() => { setActiveSubcategory(""); setSearch(""); }} className="hover:text-white">
                      {category.icon} {category.name}
                    </button>
                  </>
                )}
                {subcategory && (
                  <>
                    <ChevronLeft size={12} />
                    <span className="text-white">{subcategory.name}</span>
                  </>
                )}
              </div>

              {/* Level 1: categories */}
              {!category && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-80 overflow-y-auto pe-1">
                  {catalog.map((c) => {
                    const count = c.subcategories.reduce((sum, s) => sum + s.specialties.length, 0);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => { setActiveCategory(c.id); setActiveSubcategory(""); setSearch(""); }}
                        className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5 text-right hover:border-blue-500/50 hover:bg-zinc-900 transition-colors"
                      >
                        <span className="text-lg shrink-0">{c.icon ?? "🗂️"}</span>
                        <span className="min-w-0">
                          <span className="block text-[11px] font-bold text-white truncate">{c.name}</span>
                          <span className="block text-[9px] text-zinc-500">{count} خدمت</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Level 2: subcategories */}
              {category && !subcategory && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-80 overflow-y-auto pe-1">
                  {category.subcategories.length === 0 && (
                    <p className="text-[11px] text-zinc-500 col-span-full">زیرشاخهٔ فعالی برای این دسته وجود ندارد.</p>
                  )}
                  {category.subcategories.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => { setActiveSubcategory(s.id); setSearch(""); }}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5 text-right hover:border-blue-500/50 hover:bg-zinc-900 transition-colors"
                    >
                      <span className="text-[11px] font-bold text-white truncate">{s.name}</span>
                      <span className="text-[9px] text-zinc-500 shrink-0">{s.specialties.length} خدمت</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Level 3: specialties (tag multi-select) */}
              {subcategory && (
                <>
                  <div className="relative">
                    <Search size={14} className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="جستجو در تخصص‌ها..."
                      aria-label="جستجو در تخصص‌ها"
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-xl ps-9 pe-3 py-2 text-[11px] text-white outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 max-h-64 overflow-y-auto pe-1">
                    {filteredSpecialties.length === 0 && (
                      <p className="text-[11px] text-zinc-500">تخصصی با این عبارت یافت نشد.</p>
                    )}
                    {filteredSpecialties.map((s) => {
                      const checked = selectedActiveIds.has(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => toggleSpecialty(s.id)}
                          disabled={saving}
                          aria-pressed={checked}
                          title={s.risk ? RISK_LABEL[s.risk] : undefined}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            checked
                              ? "border-blue-500 bg-blue-600/25 text-blue-200"
                              : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700 hover:text-white"
                          }`}
                        >
                          {checked && <Check size={12} />}
                          {s.name}
                          {s.requiresLicense && <ShieldCheck size={11} className="text-amber-400" aria-label="نیازمند مجوز" />}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[9px] text-zinc-600 leading-relaxed">
                    انتخاب تخصص به‌معنای تایید هویت یا صلاحیت حرفه‌ای نیست؛ سطح احراز صلاحیت هر خدمت جداگانه بررسی می‌شود.
                    خدمات کم‌ریسک با تأیید هویت به‌صورت خودکار تایید می‌شوند؛ سایر خدمات به بررسی کارشناسی نیاز دارند.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
