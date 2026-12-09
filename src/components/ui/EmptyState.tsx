import { type ReactNode } from "react";
import { Inbox } from "lucide-react";

interface EmptyStateProps {
  /** Lucide icon (or any ReactNode). Defaults to Inbox — no emoji icons. */
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon = <Inbox size={32} />, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
      <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-surface-hover/70 text-text-muted">
        {icon}
      </div>
      <h3 className="mb-1.5 text-base font-bold text-text">{title}</h3>
      {description && <p className="mb-6 max-w-sm text-sm leading-relaxed text-text-secondary">{description}</p>}
      {action}
    </div>
  );
}
