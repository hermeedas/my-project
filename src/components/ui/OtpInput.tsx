"use client";

import { useRef } from "react";

function toAsciiDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - "۰".charCodeAt(0)))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - "٠".charCodeAt(0)))
    .replace(/\D/g, "");
}

interface OtpInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  error?: boolean;
  length?: number;
}

export function OtpInput({
  value,
  onChange,
  onComplete,
  disabled,
  error,
  length = 6,
}: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  const commit = (next: string[]) => {
    const padded = Array.from({ length }, (_, i) => next[i] ?? "");
    onChange(padded);
    const code = padded.join("");
    if (code.length === length && padded.every(Boolean)) {
      onComplete?.(code);
    }
  };

  const handleChange = (index: number, raw: string) => {
    const cleaned = toAsciiDigits(raw);
    if (!cleaned) {
      const next = [...digits];
      next[index] = "";
      commit(next);
      return;
    }

    if (cleaned.length > 1) {
      const next = [...digits];
      cleaned.slice(0, length).split("").forEach((digit, offset) => {
        next[offset] = digit;
      });
      commit(next);
      refs.current[Math.min(cleaned.length, length) - 1]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned.slice(-1);
    commit(next);
    if (index < length - 1) refs.current[index + 1]?.focus();
  };

  const handleKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      refs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index < length - 1) {
      event.preventDefault();
      refs.current[index + 1]?.focus();
    }
    if (event.key === "ArrowRight" && index > 0) {
      event.preventDefault();
      refs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const pasted = toAsciiDigits(event.clipboardData.getData("text")).slice(0, length);
    if (!pasted) return;
    const next = Array.from({ length }, (_, i) => pasted[i] ?? "");
    commit(next);
    refs.current[Math.min(pasted.length, length) - 1]?.focus();
  };

  return (
    <div className="flex justify-center gap-2" dir="ltr" role="group" aria-label="کد تایید شش رقمی">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          value={digit}
          disabled={disabled}
          onChange={(event) => handleChange(index, event.target.value)}
          onKeyDown={(event) => handleKeyDown(index, event)}
          onPaste={handlePaste}
          maxLength={1}
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          aria-label={`رقم ${index + 1} کد تأیید`}
          className={`h-14 w-11 rounded-2xl border bg-surface text-center text-xl font-bold text-text outline-none
            transition-all sm:w-12
            disabled:cursor-not-allowed disabled:opacity-55
            ${
              error
                ? "border-danger focus:border-danger focus:ring-2 focus:ring-danger/20"
                : digit
                ? "border-accent/50 focus:border-accent focus:ring-2 focus:ring-accent/20"
                : "border-border focus:border-accent focus:ring-2 focus:ring-accent/20"
            }`}
        />
      ))}
    </div>
  );
}
