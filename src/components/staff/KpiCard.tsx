import type { ReactNode } from "react";

export type KpiTone = "blue" | "green" | "amber" | "red" | "purple";

const toneStyles: Record<KpiTone, { bg: string; text: string }> = {
  blue: { bg: "bg-accent/10", text: "text-accent" },
  green: { bg: "bg-success/10", text: "text-success" },
  amber: { bg: "bg-warning/10", text: "text-warning" },
  red: { bg: "bg-danger/10", text: "text-danger" },
  purple: { bg: "bg-[#a855f7]/10", text: "text-[#a855f7]" },
};

interface KpiCardProps {
  label: string;
  value: string;
  tone?: KpiTone;
  hint?: string;
  icon?: ReactNode;
  href?: string;
}

export function KpiCard({ label, value, tone = "blue", hint, icon }: KpiCardProps) {
  const style = toneStyles[tone];
  return (
    <div className="surface-card surface-card-hover p-4 sm:p-5">
      {icon && (
        <div className={`mb-3 flex h-9 w-9 items-center justify-center rounded-xl ${style.bg} ${style.text}`}>
          {icon}
        </div>
      )}
      <div className={`num-tabular text-lg font-bold ${icon ? "text-text" : style.text}`}>{value}</div>
      <div className="mt-1 text-xs text-text-muted">{label}</div>
      {hint && <div className="mt-1 text-[11px] text-text-faint">{hint}</div>}
    </div>
  );
}
