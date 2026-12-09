"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Globe,
  Home,
  MapPin,
  Clock,
  Zap,
  Info,
  Save,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { Badge } from "@/components/ui/Badge";
import { LocationPicker } from "@/components/ui/LocationPicker";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import { CITY_BY_SLUG } from "@/db/geography";
import { DELIVERY_MODE_LABELS, type DeliveryMode, PRICE_OVERRIDE_BOUNDS } from "@/core/specialist/deliveryCapabilities";
import { ShieldCheck } from "lucide-react";

// The picker is DB-authoritative: options come from the service-booking-configs
// GET payload (`/api/specialists/me/service-booking-configs`), which serves the
// active catalog (service + subcategory + top-level category all active) with
// the DB-resolved risk decision. The seed taxonomy is never read at runtime.
interface CatalogEntry {
  id: string;
  name: string;
  slug: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  subcategoryId: string;
  subcategoryName: string;
  risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  requiresLicense: boolean;
  riskLabelFa: string | null;
  evidenceHints: string[];
}

interface CapabilityForm {
  serviceId: string;
  deliveryModes: DeliveryMode[];
  requiresVisit: boolean;
  requiresScheduling: boolean;
  acceptsUrgent: boolean;
  cityIds: string[];
  radiusKm: string;
  allowsOutsideArea: boolean;
  durationMinutes: string;
  customerPrerequisites: string;
  acceptsMilestoneWork: boolean;
  isActive: boolean;
  /**
   * This specialist's own price for the service, in Toman, as raw input text.
   * Empty means "no override" and the catalog floor (`services.min_price`)
   * applies — the precedence already implemented in `api/bookings`. Validated
   * server-side by `parseDeliveryInput`; the client never decides whether a
   * price is acceptable.
   */
  priceOverride: string;
}

interface SavedConfig extends CapabilityForm {
  id: string;
  serviceName: string;
  categoryName: string | null;
  isHybrid: boolean;
}

const EMPTY: CapabilityForm = {
  serviceId: "",
  deliveryModes: [],
  requiresVisit: false,
  requiresScheduling: false,
  acceptsUrgent: false,
  cityIds: [],
  radiusKm: "",
  allowsOutsideArea: false,
  durationMinutes: "",
  customerPrerequisites: "",
  acceptsMilestoneWork: false,
  isActive: true,
  priceOverride: "",
};

function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        playClickTick();
        onChange(!checked);
      }}
      className={`w-full text-right rounded-2xl border px-4 py-3 transition-colors ${
        checked ? "bg-blue-500/10 border-blue-500/40" : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
      }`}
      aria-pressed={checked}
      aria-label={label}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-bold text-white">{label}</span>
        <span
          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
            checked ? "bg-blue-600" : "bg-zinc-700"
          }`}
          aria-hidden="true"
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
              checked ? "right-0.5" : "right-5"
            }`}
          />
        </span>
      </div>
      {hint && <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">{hint}</p>}
    </button>
  );
}

export default function SpecialistServicesPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configs, setConfigs] = useState<SavedConfig[]>([]);
  const [form, setForm] = useState<CapabilityForm>(EMPTY);
  const [areaProvince, setAreaProvince] = useState("");
  const [areaCity, setAreaCity] = useState("");
  const [platformNote, setPlatformNote] = useState("");
  // DB-driven drill-down (Category → Subcategory → Service).
  // `form.serviceId` stays the canonical svc_ id sent to the API.
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [pickerCategory, setPickerCategory] = useState("");
  const [pickerSubcategories, setPickerSubcategories] = useState<string[]>([]);

  const load = () => {
    fetch("/api/specialists/me/service-booking-configs", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) return;
        setCatalog(d.data.catalog ?? []);
        setPlatformNote(d.data.platformPayment?.note ?? "");
        setConfigs(
          (d.data.configs ?? []).map((c: Omit<SavedConfig, "priceOverride"> & { priceOverride: number | null; serviceArea: { cityIds: string[]; radiusKm: number | null; allowsOutsideArea: boolean } }) => ({
            id: c.id,
            serviceId: c.serviceId,
            serviceName: c.serviceName,
            categoryName: c.categoryName,
            deliveryModes: c.deliveryModes,
            requiresVisit: c.requiresVisit,
            requiresScheduling: c.requiresScheduling,
            acceptsUrgent: c.acceptsUrgent,
            cityIds: c.serviceArea?.cityIds ?? [],
            radiusKm: c.serviceArea?.radiusKm != null ? String(c.serviceArea.radiusKm) : "",
            allowsOutsideArea: Boolean(c.serviceArea?.allowsOutsideArea),
            durationMinutes: c.durationMinutes != null ? String(c.durationMinutes) : "",
            customerPrerequisites: c.customerPrerequisites ?? "",
            acceptsMilestoneWork: c.acceptsMilestoneWork,
            isActive: c.isActive,
            priceOverride: c.priceOverride != null ? String(c.priceOverride) : "",
            isHybrid: c.isHybrid,
          }))
        );
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const needsArea = form.deliveryModes.includes("on_site") || form.deliveryModes.includes("in_person");
  const isOnlineOnly = form.deliveryModes.includes("online") && !needsArea;

  // ── DB-driven option lists (Category → Subcategory → Service) ─────────────
  const categoryOptions = useMemo(() => {
    const seen = new Map<string, { id: string; label: string }>();
    for (const e of catalog) {
      if (!seen.has(e.categoryId)) seen.set(e.categoryId, { id: e.categoryId, label: `${e.categoryIcon} ${e.categoryName}` });
    }
    return [...seen.values()];
  }, [catalog]);
  const subcategoryOptions = useMemo(() => {
    const seen = new Map<string, { id: string; label: string }>();
    for (const e of catalog) {
      if (e.categoryId !== pickerCategory) continue;
      if (!seen.has(e.subcategoryId)) seen.set(e.subcategoryId, { id: e.subcategoryId, label: e.subcategoryName });
    }
    return [...seen.values()];
  }, [catalog, pickerCategory]);
  const specialtyOptions = useMemo(() => {
    if (!pickerCategory) return [] as { id: string; label: string; sublabel?: string }[];
    return catalog
      .filter((e) => e.categoryId === pickerCategory &&
        (pickerSubcategories.length === 0 || pickerSubcategories.includes(e.subcategoryId)))
      .map((e) => ({ id: e.id, label: e.name, sublabel: e.subcategoryName }));
  }, [catalog, pickerCategory, pickerSubcategories]);

  const selectedService = form.serviceId ? catalog.find((e) => e.id === form.serviceId) ?? null : null;
  const selectedRisk = selectedService;

  const toggleMode = (mode: DeliveryMode) => {
    playClickTick();
    setForm((f) => ({
      ...f,
      deliveryModes: f.deliveryModes.includes(mode)
        ? f.deliveryModes.filter((m) => m !== mode)
        : [...f.deliveryModes, mode],
    }));
  };

  const addCity = () => {
    if (!areaCity) return;
    playClickTick();
    setForm((f) => ({
      ...f,
      cityIds: f.cityIds.includes(areaCity) ? f.cityIds : [...f.cityIds, areaCity],
    }));
    setAreaCity("");
  };

  const resetForm = () => {
    setForm(EMPTY);
    setPickerCategory("");
    setPickerSubcategories([]);
  };

  /** Syncs the drill-down state to a given canonical service id (DB-resolved). */
  const syncPickerToService = (serviceId: string) => {
    const entry = catalog.find((e) => e.id === serviceId);
    setPickerCategory(entry?.categoryId ?? "");
    setPickerSubcategories(entry ? [entry.subcategoryId] : []);
  };

  const editConfig = (c: SavedConfig) => {
    playClickTick();
    setForm({
      serviceId: c.serviceId,
      deliveryModes: c.deliveryModes,
      requiresVisit: c.requiresVisit,
      requiresScheduling: c.requiresScheduling,
      acceptsUrgent: c.acceptsUrgent,
      cityIds: c.cityIds,
      radiusKm: c.radiusKm,
      allowsOutsideArea: c.allowsOutsideArea,
      durationMinutes: c.durationMinutes,
      customerPrerequisites: c.customerPrerequisites,
      acceptsMilestoneWork: c.acceptsMilestoneWork,
      isActive: c.isActive,
      priceOverride: c.priceOverride,
    });
    syncPickerToService(c.serviceId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSave = async () => {
    if (!form.serviceId) {
      showToast("error", "ابتدا خدمت را انتخاب کنید");
      return;
    }
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me/service-booking-configs", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          serviceId: form.serviceId,
          deliveryModes: form.deliveryModes,
          requiresVisit: form.requiresVisit,
          requiresScheduling: form.requiresScheduling,
          acceptsUrgent: form.acceptsUrgent,
          serviceArea: {
            cityIds: form.cityIds,
            radiusKm: form.radiusKm ? Number(form.radiusKm) : null,
            allowsOutsideArea: form.allowsOutsideArea,
          },
          durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : null,
          customerPrerequisites: form.customerPrerequisites,
          acceptsMilestoneWork: form.acceptsMilestoneWork,
          isActive: form.isActive,
          // Empty → null → the catalog floor applies. The server re-validates
          // the number and rejects anything out of range (PRICE_OVERRIDE_INVALID)
          // instead of clamping, so a specialist is never charged a price they
          // did not enter.
          priceOverride: form.priceOverride.trim() === "" ? null : Number(form.priceOverride),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", data.message || "ذخیره شد");
        resetForm();
        load();
      } else {
        showToast("error", data.message || "خطا در ذخیره");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center text-xs text-zinc-400">
        در حال بارگذاری نحوه ارائه خدمات...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col font-sans">
      <ToastContainer />
      <header className="bg-[#050507]/80 backdrop-blur-xl border-b border-zinc-800/80 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <Link
              href="/specialist/dashboard"
              className="flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
            >
              <ArrowRight size={16} />
              <span>بازگشت به میز کار</span>
            </Link>
          </div>
          <h1 className="font-bold text-sm text-white">نحوه ارائه خدمات</h1>
          <div className="w-16" />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6 flex-1 w-full min-w-0">
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <p className="text-xs text-zinc-300 leading-relaxed">
            ابتدا خدماتی را که ارائه می‌دهید از طبقه‌بندی رسمی کاریکسو انتخاب کنید و مشخص کنید هر خدمت را چطور انجام می‌دهید. پس از انتخاب، سطح احراز صلاحیت هر خدمت مشخص می‌شود و می‌توانید وضعیت آن را در{" "}
            <Link href="/specialist/qualifications" className="font-bold text-blue-400 hover:underline">
              صفحهٔ احراز صلاحیت خدمات
            </Link>{" "}
            دنبال کنید. شیوه پرداخت توسط کاریکسو تعیین می‌شود.
          </p>
          {platformNote && (
            <p className="mt-3 text-[11px] text-zinc-500 flex items-start gap-2">
              <Info size={14} className="text-blue-400 shrink-0 mt-0.5" />
              {platformNote}
            </p>
          )}
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6 space-y-5">
          <h2 className="font-bold text-sm text-white">تنظیم یک خدمت</h2>

          {/* Category and service are required. Optional subcategories act as
              a multi-select filter, so users can browse one or several areas
              without making taxonomy navigation a prerequisite. */}
          <div className="space-y-3">
            <SearchPicker
              options={categoryOptions}
              value={pickerCategory}
              onChange={(opt) => {
                setPickerCategory(opt?.id || "");
                setPickerSubcategories([]);
                setForm((f) => ({ ...f, serviceId: "" }));
              }}
              label="دسته‌بندی اصلی"
              placeholder="انتخاب دسته‌بندی..."
              searchPlaceholder="جستجوی دسته‌بندی..."
              emptyMessage="دسته‌بندی یافت نشد"
              required
            />
            <fieldset disabled={!pickerCategory} className="space-y-2 disabled:opacity-50">
              <legend className="text-xs font-medium text-zinc-300">زیرشاخه‌های تخصصی (اختیاری، چندانتخابی)</legend>
              <p className="text-[11px] text-zinc-500">بدون انتخاب زیرشاخه، همهٔ خدمات دسته‌بندی نمایش داده می‌شوند.</p>
              <div className="flex flex-wrap gap-2">
                {subcategoryOptions.map((option) => {
                  const checked = pickerSubcategories.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => {
                        setPickerSubcategories((current) => checked
                          ? current.filter((id) => id !== option.id)
                          : [...current, option.id]);
                        setForm((f) => ({ ...f, serviceId: "" }));
                      }}
                      className={`rounded-full border px-3 py-1.5 text-[11px] transition-colors ${checked
                        ? "border-blue-500/50 bg-blue-500/10 text-blue-300"
                        : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500"}`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <SearchPicker
              options={specialtyOptions}
              value={form.serviceId}
              onChange={(opt) => setForm((f) => ({ ...f, serviceId: opt?.id || "" }))}
              label="خدمت"
              placeholder={pickerCategory ? "انتخاب خدمت" : "ابتدا دسته‌بندی اصلی را انتخاب کنید"}
              searchPlaceholder="جستجوی خدمت..."
              emptyMessage="خدمتی یافت نشد"
              disabled={!pickerCategory}
              required
            />
          </div>

          {selectedService && (
            <p className="text-[11px] text-zinc-500">
              خدمت انتخاب‌شده: {selectedService.name}
            </p>
          )}

          {/* Qualification requirement preview for the chosen service, so the
              specialist knows up front what احراز صلاحیت this service needs. */}
          {selectedRisk && (
            <div
              className={`rounded-2xl border p-4 ${
                selectedRisk.requiresLicense
                  ? "border-red-500/30 bg-red-500/5"
                  : selectedRisk.risk === "HIGH"
                    ? "border-amber-500/30 bg-amber-500/5"
                    : "border-blue-500/20 bg-blue-500/5"
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <ShieldCheck size={14} className="text-blue-400" />
                <span className="text-xs font-bold text-white">
                  سطح احراز صلاحیت این خدمت: {selectedRisk.riskLabelFa ?? selectedRisk.risk}
                </span>
              </div>
              {selectedRisk.requiresLicense ? (
                <p className="text-[11px] text-red-300 leading-relaxed">
                  این خدمت نیازمند پروانه/مجوز قانونی معتبر است و پس از تایید مدارک توسط تیم کاریکسو قابل ارائه می‌شود.
                </p>
              ) : selectedRisk.risk === "LOW" ? (
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  این خدمت کم‌ریسک است؛ با تایید هویت به‌صورت خودکار تایید می‌شود.
                </p>
              ) : (
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  برای این خدمت پس از تایید هویت، بررسی مدارک/سابقه لازم است.
                </p>
              )}
              {selectedRisk.evidenceHints.length > 0 && (
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  مدارک/شواهد پیشنهادی: {selectedRisk.evidenceHints.join("، ")}
                </p>
              )}
              <Link
                href="/specialist/verification"
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-blue-400 hover:underline"
              >
                مدیریت احراز صلاحیت و مدارک
                <ArrowRight size={12} />
              </Link>
            </div>
          )}

          <div>
            <p className="text-xs font-medium text-zinc-300 mb-2">روش ارائه</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: "online" as const, icon: <Globe size={16} />, hint: "مشاوره، فایل، پروژه از راه دور" },
                  { id: "in_person" as const, icon: <Home size={16} />, hint: "مشتری به محل شما می‌آید" },
                  { id: "on_site" as const, icon: <MapPin size={16} />, hint: "شما به محل مشتری می‌روید" },
                ] as const
              ).map((m) => {
                const on = form.deliveryModes.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggleMode(m.id)}
                    aria-pressed={on}
                    aria-label={DELIVERY_MODE_LABELS[m.id]}
                    className={`rounded-2xl border p-3 text-right transition-colors ${
                      on ? "bg-blue-500/10 border-blue-500/40" : "bg-zinc-950 border-zinc-800"
                    }`}
                  >
                    <div className={`mb-1 ${on ? "text-blue-400" : "text-zinc-500"}`}>{m.icon}</div>
                    <div className="text-xs font-bold text-white">{DELIVERY_MODE_LABELS[m.id]}</div>
                    <div className="text-[10px] text-zinc-400 mt-0.5">{m.hint}</div>
                  </button>
                );
              })}
            </div>
            {form.deliveryModes.includes("online") && needsArea && (
              <p className="text-[11px] text-cyan-400 mt-2">حالت ترکیبی: آنلاین و حضوری با هم فعال است.</p>
            )}
          </div>

          {form.deliveryModes.length > 0 && (
            <div className="space-y-3">
              {!isOnlineOnly && (
                <Toggle
                  checked={form.requiresVisit}
                  onChange={(v) => setForm((f) => ({ ...f, requiresVisit: v }))}
                  label="نیاز به بازدید اولیه"
                  hint="قبل از شروع کار یک نوبت بازدید هماهنگ می‌شود."
                />
              )}
              <Toggle
                checked={form.requiresScheduling}
                onChange={(v) => setForm((f) => ({ ...f, requiresScheduling: v }))}
                label="نیاز به زمان‌بندی"
                hint="روز و ساعت کار از قبل مشخص می‌شود. تقویم کاری در بخش رزرو تنظیم می‌شود."
              />
              <Toggle
                checked={form.acceptsUrgent}
                onChange={(v) => setForm((f) => ({ ...f, acceptsUrgent: v }))}
                label="پذیرش درخواست فوری"
              />
              <Toggle
                checked={form.isActive}
                onChange={(v) => setForm((f) => ({ ...f, isActive: v }))}
                label="این خدمت فعال باشد"
              />
            </div>
          )}

          {needsArea && (
            <div className="space-y-3 border-t border-zinc-800 pt-4">
              <h3 className="text-xs font-bold text-white flex items-center gap-2">
                <MapPin size={14} className="text-blue-400" />
                محدوده خدمت
              </h3>
              <p className="text-[11px] text-zinc-500">آدرس دقیق منزل نمایش داده نمی‌شود؛ فقط شهر یا شعاع خدمت.</p>
              <LocationPicker
                provinceSlug={areaProvince}
                citySlug={areaCity}
                onChange={({ provinceSlug, citySlug }) => {
                  setAreaProvince(provinceSlug);
                  setAreaCity(citySlug);
                }}
              />
              <Button type="button" size="sm" variant="outline" className="border-zinc-800 text-xs" onClick={addCity} disabled={!areaCity}>
                <Plus size={14} className="ml-1" />
                افزودن شهر به محدوده
              </Button>
              {form.cityIds.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {form.cityIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, cityIds: f.cityIds.filter((c) => c !== id) }))}
                      className="px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs text-blue-300"
                    >
                      {CITY_BY_SLUG.get(id)?.name ?? id} ×
                    </button>
                  ))}
                </div>
              )}
              <label className="block text-xs text-zinc-300" htmlFor="cap-radius">
                شعاع خدمت (کیلومتر)
              </label>
              <input
                id="cap-radius"
                type="number"
                min={0}
                max={500}
                value={form.radiusKm}
                onChange={(e) => setForm((f) => ({ ...f, radiusKm: e.target.value }))}
                aria-label="شعاع خدمت به کیلومتر"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500"
              />
              <Toggle
                checked={form.allowsOutsideArea}
                onChange={(v) => setForm((f) => ({ ...f, allowsOutsideArea: v }))}
                label="امکان ارائه خارج از این محدوده با هماهنگی"
              />
            </div>
          )}

          {form.requiresScheduling && (
            <p className="text-[11px] text-zinc-400 flex items-center gap-2">
              <Clock size={14} className="text-cyan-400" />
              ساعات و ظرفیت روزانه را در{" "}
              <Link href="/specialist/booking" className="text-blue-400 hover:underline">
                تقویم کاری
              </Link>{" "}
              تنظیم کنید.
            </p>
          )}

          {form.deliveryModes.length > 0 && (
            <>
              <label className="block text-xs text-zinc-300" htmlFor="cap-duration">
                مدت تقریبی (دقیقه) — اختیاری
              </label>
              <input
                id="cap-duration"
                type="number"
                min={0}
                value={form.durationMinutes}
                onChange={(e) => setForm((f) => ({ ...f, durationMinutes: e.target.value }))}
                aria-label="مدت تقریبی خدمت به دقیقه"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500"
              />
              {/* ── Per-service price (writes `service_booking_configs.price_override`)
                  This is the price the booking engine actually charges: it reads
                  `serviceConfig?.priceOverride ?? service.minPrice`. Left empty,
                  the catalog floor applies — the pre-existing behaviour. The
                  bounds come from the column's decimal(15,2) precision and are
                  re-checked server-side; a rejected price surfaces the API's own
                  Persian message rather than being clamped silently. */}
              <label className="block text-xs text-zinc-300" htmlFor="cap-price">
                قیمت این خدمت (تومان) — اختیاری
              </label>
              <input
                id="cap-price"
                type="number"
                min={PRICE_OVERRIDE_BOUNDS.min}
                max={PRICE_OVERRIDE_BOUNDS.max}
                step={1}
                inputMode="numeric"
                value={form.priceOverride}
                onChange={(e) => setForm((f) => ({ ...f, priceOverride: e.target.value }))}
                aria-label="قیمت اختصاصی این خدمت به تومان"
                placeholder="خالی = قیمت پایه کاتالوگ"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500"
              />
              <p className="text-[11px] text-zinc-500">
                اگر خالی بگذارید، قیمت پایه کاتالوگ برای این خدمت اعمال می‌شود. این قیمت فقط
                روی پیشنهاد خود شما اثر دارد.
              </p>
              <label className="block text-xs text-zinc-300" htmlFor="cap-prereq">
                اطلاعاتی که مشتری باید از قبل بدهد — اختیاری
              </label>
              <textarea
                id="cap-prereq"
                rows={2}
                value={form.customerPrerequisites}
                onChange={(e) => setForm((f) => ({ ...f, customerPrerequisites: e.target.value }))}
                aria-label="پیش‌نیاز اطلاعات مشتری"
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500 resize-none"
              />
              <Toggle
                checked={form.acceptsMilestoneWork}
                onChange={(v) => setForm((f) => ({ ...f, acceptsMilestoneWork: v }))}
                label="آماده انجام کار مرحله‌ای هستم"
                hint="این فقط اعلام آمادگی است. نحوه پرداخت را سیاست کاریکسو مشخص می‌کند."
              />
            </>
          )}

          <Button
            onClick={handleSave}
            loading={saving}
            disabled={!form.serviceId}
            className="w-full cta-shine bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-2xl py-3.5 text-xs"
          >
            <Save size={14} className="ml-1" />
            ذخیره نحوه ارائه این خدمت
          </Button>
        </div>

        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <h2 className="font-bold text-sm text-white mb-4">خدمات تنظیم‌شده</h2>
          {configs.length === 0 ? (
            <p className="text-xs text-zinc-500">هنوز خدمتی تنظیم نشده. تا آن زمان در بازار مثل قبل دیده می‌شوید.</p>
          ) : (
            <div className="space-y-3">
              {configs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => editConfig(c)}
                  aria-label={`ویرایش نحوه ارائه ${c.serviceName}`}
                  className="w-full text-right bg-zinc-950 border border-zinc-800 rounded-2xl p-4 hover:border-blue-500/30 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-sm text-white">{c.serviceName}</div>
                      {c.categoryName && <div className="text-[11px] text-zinc-500 mt-0.5">{c.categoryName}</div>}
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {c.deliveryModes.map((m) => (
                          <Badge key={m} variant="info" size="sm">
                            {DELIVERY_MODE_LABELS[m]}
                          </Badge>
                        ))}
                        {!c.isActive && (
                          <Badge variant="default" size="sm">
                            غیرفعال
                          </Badge>
                        )}
                        {c.acceptsUrgent && (
                          <Badge variant="warning" size="sm">
                            <Zap size={10} className="ml-0.5" />
                            فوری
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
