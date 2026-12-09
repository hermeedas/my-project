import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

type AlertTone = "info" | "success" | "warning" | "danger";

const tones: Record<AlertTone, { wrap: string; icon: string; Icon: typeof Info }> = {
  info: { wrap: "border-accent/25 bg-accent/8", icon: "text-accent", Icon: Info },
  success: { wrap: "border-success/25 bg-success/8", icon: "text-success", Icon: CheckCircle2 },
  warning: { wrap: "border-warning/25 bg-warning/8", icon: "text-warning", Icon: AlertTriangle },
  danger: { wrap: "border-danger/25 bg-danger/8", icon: "text-danger", Icon: AlertCircle },
};

interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function Alert({ tone = "info", title, children, action, className = "" }: AlertProps) {
  const meta = tones[tone];
  const Icon = meta.Icon;

  return (
    <div
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 ${meta.wrap} ${className}`}
    >
      <Icon size={18} className={`mt-0.5 shrink-0 ${meta.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="text-sm font-bold text-text">{title}</p>}
        {children && <div className={`text-xs leading-relaxed text-text-secondary ${title ? "mt-0.5" : ""}`}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
