"use client";

// ─── KARIXO SEARCH PICKER ──────────────────────────────────────────────────
// The single base component for every searchable Select / Combobox in the
// project (categories, provinces, cities, roles, modules, filters, ...).
// No page or form should implement its own dropdown — they all render this.
//
// Behaviour:
//   - width of the floating panel always equals the trigger's width
//   - panel height clamped to 300–350px, only the option list scrolls
//   - smart up/down flip so it never runs off-screen, tracks scroll/resize
//   - closes on outside click and Escape; full Arrow Up/Down + Enter support
//   - Persian/Arabic-robust, real-time search with highlighted matches
//   - loading skeleton + empty state built in
//
// Visuals (border radius, shadow, padding, colors) come 1:1 from the
// existing Design System — nothing new was introduced.

import { useEffect, useMemo, useRef, useState, useId } from "react";
import { Search, ChevronDown, X, Check } from "lucide-react";
import { DropdownPanel } from "./DropdownPanel";
import { Skeleton } from "./Skeleton";
import { HighlightMatch } from "./HighlightMatch";
import { matchesQuery } from "@/core/utils/persianSearch";

export interface SearchPickerOption {
  id: string;
  label: string;
  sublabel?: string;
  icon?: string;
  disabled?: boolean;
}

interface SearchPickerProps {
  options: SearchPickerOption[];
  value?: string | null;
  onChange: (option: SearchPickerOption | null) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  loading?: boolean;
  error?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  /** Show the clear (×) button once a value is selected. Defaults to true. */
  clearable?: boolean;
  className?: string;
}

export function SearchPicker({
  options,
  value,
  onChange,
  placeholder = "انتخاب کنید...",
  searchPlaceholder = "جستجو...",
  emptyMessage = "موردی یافت نشد",
  loading,
  error,
  label,
  required,
  disabled,
  clearable = true,
  className = "",
}: SearchPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const selected = useMemo(() => options.find((o) => o.id === value), [options, value]);

  const filtered = useMemo(() => {
    if (!search.trim()) return options;
    return options.filter(
      (o) => matchesQuery(o.label, search) || (o.sublabel && matchesQuery(o.sublabel, search))
    );
  }, [options, search]);

  // Keyboard selection is clamped to the visible list during render, so a
  // stale index can never escape bounds (previously enforced by an effect).
  const resolvedIndex =
    activeIndex >= filtered.length || activeIndex < 0
      ? filtered.length > 0
        ? 0
        : -1
      : activeIndex;

  const close = () => {
    setOpen(false);
    setSearch("");
  };



  // Focus the search field the moment the panel opens.
  useEffect(() => {
    if (open) {
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
  }, [open]);

  // Keep the keyboard-active row visible while navigating.
  useEffect(() => {
    if (resolvedIndex >= 0) {
      optionRefs.current[resolvedIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [resolvedIndex]);

  const toggleOpen = () => {
    if (disabled) return;
    setOpen((o) => !o);
  };

  const handleSelect = (option: SearchPickerOption) => {
    if (option.disabled) return;
    onChange(option);
    close();
    triggerRef.current?.focus();
  };

  const handleClear = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    onChange(null);
    setSearch("");
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (!open && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (open && e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex(Math.min(resolvedIndex + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex(Math.max(resolvedIndex - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = filtered[resolvedIndex];
      if (option) handleSelect(option);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      triggerRef.current?.focus();
    }
  };

  return (
    <div className={`w-full ${className}`}>
      {label && (
        <label className="mb-1.5 block text-sm font-medium text-text-secondary">
          {label}
          {required && <span className="mr-1 text-danger">*</span>}
        </label>
      )}

      <div
        ref={triggerRef}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-disabled={disabled}
        aria-label={label || placeholder || "انتخاب"}
        onClick={toggleOpen}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full cursor-pointer items-center justify-between rounded-xl border bg-surface
          px-4 py-2.5 text-sm outline-none transition-all duration-200
          ${disabled ? "cursor-not-allowed opacity-50" : ""}
          ${
            error
              ? "border-danger"
              : open
              ? "border-accent ring-2 ring-accent/20"
              : "border-border hover:border-border-light"
          }`}
      >
        <span className={`truncate ${selected ? "text-text" : "text-text-faint"}`}>
          {selected ? (
            <span className="flex items-center gap-2">
              {selected.icon && <span>{selected.icon}</span>}
              {selected.label}
            </span>
          ) : (
            placeholder
          )}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {clearable && selected && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="پاک کردن انتخاب"
              className="rounded-lg p-0.5 text-text-muted hover:bg-surface-active"
            >
              <X size={14} />
            </button>
          )}
          <ChevronDown
            size={16}
            className={`text-text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          />
        </div>
      </div>

      {error && <p className="mt-1.5 text-xs text-danger">{error}</p>}

      <DropdownPanel
        open={open}
        anchorRef={triggerRef}
        panelRef={panelRef}
        onClose={close}
        id={listboxId}
        ariaLabel={label || placeholder}
      >
        <div className="shrink-0 border-b border-border p-3">
          <div className="relative">
            <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              ref={inputRef}
              aria-label="جستجو در گزینه‌ها"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setActiveIndex(filtered.length > 0 ? 0 : -1);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={searchPlaceholder}
              role="searchbox"
              aria-autocomplete="list"
              className="w-full rounded-xl border border-border bg-bg py-2 pr-9 pl-3 text-sm
                text-text outline-none placeholder:text-text-faint focus:border-accent"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5">
          {loading ? (
            <div className="space-y-1.5 p-1.5">
              <Skeleton className="h-10 w-full rounded-xl" count={4} />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-6 text-center">
              <Search size={20} className="text-surface-active" />
              <p className="text-sm text-text-muted">{emptyMessage}</p>
            </div>
          ) : (
            filtered.map((option, index) => {
              const isSelected = option.id === value;
              const isActive = index === resolvedIndex;
              return (
                <button
                  key={option.id}
                  ref={(el) => {
                    optionRefs.current[index] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => handleSelect(option)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right text-sm
                    transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40
                    ${isSelected ? "bg-accent/10 text-accent" : "text-text"}
                    ${!isSelected && isActive ? "bg-surface-hover" : ""}`}
                >
                  {option.icon && <span className="shrink-0 text-lg">{option.icon}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <HighlightMatch text={option.label} query={search} />
                    </span>
                    {option.sublabel && (
                      <span className="block truncate text-xs text-text-muted">
                        <HighlightMatch text={option.sublabel} query={search} />
                      </span>
                    )}
                  </span>
                  {isSelected && <Check size={16} className="shrink-0 text-accent" />}
                </button>
              );
            })
          )}
        </div>
      </DropdownPanel>
    </div>
  );
}
