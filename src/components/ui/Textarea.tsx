"use client";

import { TextareaHTMLAttributes, forwardRef, useId } from "react";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, hint, className = "", ...props }, ref) => {
    const labelId = useId();
    return (
      <div className="w-full">
        {label && (
          <label htmlFor={labelId} className="mb-1.5 block text-sm font-medium text-text-secondary">
            {label}
            {props.required && <span className="mr-1 text-danger">*</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={label ? labelId : undefined}
          dir={props.dir ?? "auto"}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${labelId}-error` : hint ? `${labelId}-hint` : undefined}
          className={`w-full resize-none rounded-xl border bg-surface px-4 py-3 text-sm leading-relaxed text-text
            placeholder:text-text-faint outline-none transition-all duration-200
            disabled:cursor-not-allowed disabled:opacity-55
            ${
              error
                ? "border-danger focus:ring-2 focus:ring-danger/20"
                : "border-border hover:border-border-light focus:border-accent focus:ring-2 focus:ring-accent/20"
            }
            ${className}`}
          {...props}
        />
        {error && (
          <p id={`${labelId}-error`} className="mt-1.5 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
        {hint && !error && (
          <p id={`${labelId}-hint`} className="mt-1.5 text-xs text-text-muted">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = "Textarea";
export { Textarea };
