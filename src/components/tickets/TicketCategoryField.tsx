"use client";

// ─── TICKET CATEGORY & PRIORITY FIELDS ─────────────────────────────────────
// The category decides *who* owns the ticket (team), the priority decides the
// SLA clock, so both are part of the ticket's contract — not decoration.
//
// They are rendered as ALWAYS-VISIBLE radio groups instead of a floating
// dropdown because this form lives inside a modal:
//
//   • nothing has to be portalled, positioned or made clickable inside a Radix
//     dialog — the most common way a "picker inside a modal" silently fails on
//     real devices (touch targets, iOS visual viewport, focus traps);
//   • all seven categories are visible at once with their icon and what they
//     cover, so the choice is unambiguous instead of hidden behind two clicks;
//   • native `<input type="radio">` gives keyboard arrow navigation, screen
//     reader semantics and form submission for free.
//
// The options come from `@/core/tickets/taxonomy` — the same module the API
// validates with — so the form can never offer a category the server rejects.

import { useId } from "react";
import { Check } from "lucide-react";
import {
  PUBLIC_TICKET_PRIORITIES,
  TICKET_CATEGORIES,
  type TicketCategoryDefinition,
} from "@/core/tickets/taxonomy";

interface CategoryFieldProps {
  value: string;
  onChange: (category: TicketCategoryDefinition) => void;
  error?: string;
}

export function TicketCategoryField({ value, onChange, error }: CategoryFieldProps) {
  const groupName = useId();

  return (
    <fieldset className="w-full">
      <legend className="mb-1.5 block text-sm font-medium text-text-secondary">
        دسته‌بندی موضوع
        <span className="mr-1 text-danger">*</span>
      </legend>

      <div
        className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${
          error ? "rounded-2xl ring-1 ring-danger/60" : ""
        } p-0.5`}
      >
        {TICKET_CATEGORIES.map((category) => {
          const id = `${groupName}-${category.id}`;
          const checked = value === category.id;
          return (
            <label
              key={category.id}
              htmlFor={id}
              className={`group relative flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 transition-all ${
                checked
                  ? "border-accent bg-accent/10 shadow-[0_0_0_1px_rgba(59,130,246,0.35)]"
                  : "border-border bg-surface hover:border-border-light hover:bg-surface-hover"
              }`}
            >
              <input
                id={id}
                type="radio"
                name={groupName}
                value={category.id}
                checked={checked}
                onChange={() => onChange(category)}
                aria-label={`${category.label} — ${category.description}`}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-base ${
                  checked ? "bg-accent/15" : "bg-surface-muted"
                }`}
              >
                {category.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold text-text`}>
                    {category.label}
                  </span>
                  {checked && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-text-muted">
                  {category.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>

      {error ? (
        <p className="mt-1.5 text-xs text-danger">{error}</p>
      ) : (
        <p className="mt-1.5 text-[10px] text-text-muted">
          دسته‌بندی تعیین می‌کند تیکت به کدام تیم (پشتیبانی، مالی یا شورای داوری) ارجاع شود.
        </p>
      )}
    </fieldset>
  );
}

interface PriorityFieldProps {
  value: string;
  /** The default the taxonomy would apply, shown as the pre-selected option. */
  fallback: string;
  /** A customer can never pick above the category ceiling — the list is filtered. */
  maxPriority?: string;
  onChange: (priority: string) => void;
}

const PRIORITY_HINT: Record<string, string> = {
  low: "پاسخ تا ۷۲ ساعت",
  normal: "پاسخ تا ۲۴ ساعت",
  high: "پاسخ تا ۸ ساعت",
  urgent: "پاسخ تا ۲ ساعت",
};

const ORDER = ["low", "normal", "high", "urgent"];

export function TicketPriorityField({ value, fallback, maxPriority, onChange }: PriorityFieldProps) {
  const selected = value || fallback;
  const ceiling = ORDER.indexOf(maxPriority ?? "high");

  const options = PUBLIC_TICKET_PRIORITIES.filter((priority) => {
    const index = ORDER.indexOf(priority.id);
    return ceiling < 0 ? true : index <= ceiling;
  });

  return (
    <fieldset className="w-full">
      <legend className="mb-1.5 block text-sm font-medium text-text-secondary">اولویت</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="اولویت تیکت">
        {options.map((priority) => {
          const checked = selected === priority.id;
          return (
            <label
              key={priority.id}
              className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-all ${
                checked
                  ? "border-accent bg-accent/10 font-bold text-text"
                  : "border-border bg-surface text-text-secondary hover:border-border-light hover:text-text"
              }`}
            >
              <input
                type="radio"
                name="ticket-priority"
                value={priority.id}
                checked={checked}
                onChange={() => onChange(priority.id)}
                aria-label={`${priority.label} — ${PRIORITY_HINT[priority.id] ?? ""}`}
                className="sr-only"
              />
              <span>{priority.label}</span>
              <span className="text-[10px] font-normal text-text-muted">
                {PRIORITY_HINT[priority.id] ?? ""}
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-1.5 text-[10px] text-text-muted">
        اولویت پیشنهادی برای این دسته:{" "}
        {PUBLIC_TICKET_PRIORITIES.find((p) => p.id === fallback)?.label ?? "عادی"}
      </p>
    </fieldset>
  );
}
