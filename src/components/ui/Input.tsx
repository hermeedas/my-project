"use client";

import { InputHTMLAttributes, forwardRef, useId, useState } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  icon?: React.ReactNode;
  leftIcon?: React.ReactNode;
  success?: boolean;
  loading?: boolean;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, icon, leftIcon, success, loading, className = "", disabled, ...props }, ref) => {
    const [focused, setFocused] = useState(false);
    const labelId = useId();

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={labelId} className="mb-1.5 block text-sm font-medium text-text-secondary">
            {label}
            {props.required && <span aria-hidden="true" className="mr-1 text-danger">*</span>}
          </label>
        )}
        <div className="relative">
          {icon && (
            <span aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted">
              {icon}
            </span>
          )}
          <input
            ref={ref}
            id={label ? labelId : undefined}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${labelId}-error` : hint ? `${labelId}-hint` : undefined}
            dir={props.dir ?? "auto"}
            onFocus={(e) => {
              setFocused(true);
              props.onFocus?.(e);
            }}
            onBlur={(e) => {
              setFocused(false);
              props.onBlur?.(e);
            }}
            className={`min-h-11 w-full rounded-xl border bg-surface px-4 py-2.5 text-sm text-text
              placeholder:text-text-faint outline-none transition-all duration-200
              disabled:cursor-not-allowed disabled:opacity-55
              ${icon ? "pr-10" : ""} ${leftIcon || loading ? "pl-10" : ""}
              ${
                error
                  ? "border-danger focus:border-danger focus:ring-2 focus:ring-danger/20"
                  : success
                  ? "border-success focus:border-success focus:ring-2 focus:ring-success/20"
                  : focused
                  ? "border-accent focus:ring-2 focus:ring-accent/20"
                  : "border-border hover:border-border-light"
              }
              ${className}`}
            {...props}
          />
          {leftIcon && !loading && (
            <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
              {leftIcon}
            </span>
          )}
          {loading && (
            <span className="absolute left-3 top-1/2 -translate-y-1/2">
              <svg className="h-4 w-4 animate-spin text-accent" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            </span>
          )}
        </div>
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

Input.displayName = "Input";
export { Input, type InputProps };
