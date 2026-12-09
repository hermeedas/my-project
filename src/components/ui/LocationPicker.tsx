"use client";

// ─── KARIXO LOCATION PICKER ────────────────────────────────────────────────
// The single component for choosing a province + city anywhere in the app.
// Guarantees the dependency contract in one place:
//   - city list is always derived from the selected province
//   - changing province resets the city automatically
//   - city picker is disabled until a province is chosen
// Built on SearchPicker, so look/feel/keyboard/search are identical to
// every other dropdown in the project.

import { useMemo } from "react";
import { SearchPicker } from "./SearchPicker";
import { PROVINCES, getCitiesByProvince } from "@/db/geography";

interface LocationPickerProps {
  provinceSlug: string;
  citySlug: string;
  onChange: (next: { provinceSlug: string; citySlug: string }) => void;
  provinceLabel?: string;
  cityLabel?: string;
  provincePlaceholder?: string;
  cityPlaceholder?: string;
  required?: boolean;
  /** Renders both pickers in a single row (default) or stacked. */
  layout?: "row" | "stacked";
  className?: string;
}

export function LocationPicker({
  provinceSlug,
  citySlug,
  onChange,
  provinceLabel = "استان",
  cityLabel = "شهر",
  provincePlaceholder = "انتخاب استان",
  cityPlaceholder = "انتخاب شهر",
  required,
  layout = "row",
  className = "",
}: LocationPickerProps) {
  const provinceOptions = useMemo(
    () => PROVINCES.map((p) => ({ id: p.slug, label: p.name })),
    []
  );

  // Recomputed whenever the province changes — never a stale/static list.
  const cityOptions = useMemo(
    () =>
      getCitiesByProvince(provinceSlug).map((city) => ({
        id: city.slug,
        label: city.name,
        sublabel: city.countyName !== city.name ? `شهرستان ${city.countyName}` : undefined,
      })),
    [provinceSlug]
  );

  const wrapper =
    layout === "row" ? "grid grid-cols-1 sm:grid-cols-2 gap-4" : "space-y-4";

  return (
    <div className={`${wrapper} ${className}`}>
      <SearchPicker
        options={provinceOptions}
        value={provinceSlug}
        // Selecting a new province always clears the city.
        onChange={(opt) => onChange({ provinceSlug: opt?.id ?? "", citySlug: "" })}
        label={provinceLabel}
        placeholder={provincePlaceholder}
        searchPlaceholder="جستجوی استان..."
        emptyMessage="استانی یافت نشد"
        required={required}
      />

      <SearchPicker
        options={cityOptions}
        value={citySlug}
        onChange={(opt) => onChange({ provinceSlug, citySlug: opt?.id ?? "" })}
        label={cityLabel}
        placeholder={provinceSlug ? cityPlaceholder : "ابتدا استان را انتخاب کنید"}
        searchPlaceholder="جستجوی شهر..."
        emptyMessage="شهری یافت نشد"
        required={required}
        disabled={!provinceSlug}
      />
    </div>
  );
}
