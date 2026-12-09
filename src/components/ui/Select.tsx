"use client";

import { forwardRef, useId, type ChangeEvent, type SelectHTMLAttributes } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { Label } from "./Label";

export interface SelectOption {
  id: string;
  label: string;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
  options: SelectOption[];
  placeholder?: string;
}

// Radix Select treats an empty string as the "nothing selected" sentinel, so a
// selectable option whose id is "" (e.g. "همه وضعیت‌ها") is mapped to an
// internal sentinel value and translated back on the way out. Callers keep
// passing/receiving "" exactly as they did with the native <select>.
const NONE = "__karixo_none__";

/** Internal helpers (exported for the a11y contract suite). */
export function toInternalValue(value: string | number | readonly string[] | undefined) {
  return value === "" || value === undefined ? NONE : String(value);
}
export function toExternalValue(value: string) {
  return value === NONE ? "" : value;
}

const Select = forwardRef<HTMLButtonElement, SelectProps>(
  ({ label, error, hint, options, placeholder, className = "", id, required, disabled, value, name, ...props }, ref) => {
    const generatedId = useId();
    const selectId = id ?? generatedId;
    const hasEmptyOption = options.some((o) => o.id === "");
    const showPlaceholder = Boolean(placeholder) && !hasEmptyOption;

    return (
      <div className="w-full">
        {label && (
          <Label htmlFor={selectId} className="mb-1.5 block text-sm font-medium text-text-secondary">
            {label}
            {required && <span className="mr-1 text-danger">*</span>}
          </Label>
        )}
        <SelectPrimitive.Root
          value={toInternalValue(value)}
          onValueChange={(next) => {
            // Keep the native <select> event shape so callers (`e.target.value`)
            // compile and behave unchanged.
            props.onChange?.({
              target: { value: toExternalValue(next) },
            } as unknown as ChangeEvent<HTMLSelectElement>);
          }}
          name={name}
          required={required}
          disabled={disabled}
        >
          <SelectPrimitive.Trigger
            ref={ref}
            id={selectId}
            aria-label={props["aria-label"]}
            aria-invalid={error ? true : undefined}
            aria-describedby={
              error ? `${selectId}-error` : hint ? `${selectId}-hint` : undefined
            }
            className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-control border
              bg-surface px-4 py-2.5 text-sm text-text outline-none
              transition-all duration-200
              disabled:cursor-not-allowed disabled:opacity-55
              data-[placeholder]:text-text-faint
              ${
                error
                  ? "border-danger focus:border-danger focus:ring-2 focus:ring-danger/20"
                  : "border-border hover:border-border-light focus:border-accent focus:ring-2 focus:ring-accent/20"
              }
              ${className}`}
          >
            <span className="truncate">
              <SelectPrimitive.Value placeholder={showPlaceholder ? placeholder : undefined} />
            </span>
            <SelectPrimitive.Icon>
              <ChevronDown size={16} className="shrink-0 text-text-muted" aria-hidden="true" />
            </SelectPrimitive.Icon>
          </SelectPrimitive.Trigger>
          <SelectPrimitive.Portal>
            <SelectPrimitive.Content
              position="popper"
              sideOffset={6}
              className="z-[1100] w-[var(--radix-select-trigger-width)] overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl animate-fade-in"
            >
              <SelectPrimitive.Viewport className="max-h-64 p-1.5">
                {options.map((option) => (
                  <SelectPrimitive.Item
                    key={option.id}
                    value={toInternalValue(option.id)}
                    className="flex w-full cursor-pointer select-none items-center gap-2 rounded-xl px-3 py-2.5 text-right text-sm text-text
                      outline-none transition-colors duration-150
                      data-[highlighted]:bg-surface-hover data-[highlighted]:text-text data-[state=checked]:text-accent"
                  >
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                    <SelectPrimitive.ItemIndicator className="mr-auto">
                      <Check size={16} aria-hidden="true" />
                    </SelectPrimitive.ItemIndicator>
                  </SelectPrimitive.Item>
                ))}
              </SelectPrimitive.Viewport>
            </SelectPrimitive.Content>
          </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
        {error && (
          <p id={`${selectId}-error`} className="mt-1.5 text-xs text-danger">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={`${selectId}-hint`} className="mt-1.5 text-xs text-text-muted">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = "Select";
export { Select, type SelectProps };
