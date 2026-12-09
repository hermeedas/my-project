"use client";

import { InputHTMLAttributes, forwardRef, useId } from "react";
import { Check } from "lucide-react";

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string;
  description?: string;
  error?: string;
}

const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ label, description, error, className = "", id, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
      <div className="w-full">
        <label
          htmlFor={inputId}
          className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors
            ${error ? "border-danger/50 bg-danger/5" : "border-border bg-surface-muted hover:bg-surface-hover"}
            ${className}`}
        >
          <span className="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
            <input
              ref={ref}
              id={inputId}
              type="checkbox"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${inputId}-error` : description ? `${inputId}-desc` : undefined}
              className="peer h-5 w-5 cursor-pointer appearance-none rounded-md border-2 border-border bg-bg
                transition-all checked:border-accent checked:bg-accent
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              {...props}
            />
            <Check
              size={13}
              className="pointer-events-none absolute text-white opacity-0 transition-opacity peer-checked:opacity-100"
              aria-hidden="true"
            />
          </span>
          {(label || description) && (
            <span className="min-w-0 flex-1">
              {label && <span className="block text-sm font-medium text-text">{label}</span>}
              {description && (
                <span id={`${inputId}-desc`} className="mt-0.5 block text-xs leading-relaxed text-text-muted">
                  {description}
                </span>
              )}
            </span>
          )}
        </label>
        {error && (
          <p id={`${inputId}-error`} className="mt-1.5 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }
);

Checkbox.displayName = "Checkbox";
export { Checkbox, type CheckboxProps };
