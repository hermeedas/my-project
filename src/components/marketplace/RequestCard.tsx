import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, Clock, FileText, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatRelativeTime, formatToman } from "@/core/utils/jalali";

function formatBudget(min?: number | null, max?: number | null): string | null {
  if (min == null && max == null) return null;
  if (min != null && max != null && min === max) return formatToman(min);
  if (min != null && max != null) return `${formatToman(min)} — ${formatToman(max)}`;
  return formatToman(min ?? max ?? 0);
}

interface RequestCardProps {
  href: string;
  title: string;
  description?: string | null;
  categoryName?: string | null;
  status?: string;
  isUrgent?: boolean;
  offerCount?: number;
  createdAt?: string;
  budgetMin?: number | null;
  budgetMax?: number | null;
  location?: string | null;
  footer?: ReactNode;
  highlight?: boolean;
  onClick?: () => void;
}

export function RequestCard({
  href,
  title,
  description,
  categoryName,
  status,
  isUrgent,
  offerCount,
  createdAt,
  budgetMin,
  budgetMax,
  location,
  footer,
  highlight,
  onClick,
}: RequestCardProps) {
  const budget = formatBudget(budgetMin, budgetMax);

  return (
    <Link
      href={href as never}
      onClick={onClick}
      className={`surface-card surface-card-hover card-lift block p-4 sm:p-5
        ${highlight ? "border-warning/35 bg-warning/5" : ""}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <h3 className="truncate text-sm font-bold text-text">{title}</h3>
            {isUrgent && (
              <Badge variant="danger" size="sm">
                فوری
              </Badge>
            )}
          </div>
          {description && (
            <p className="mb-3 line-clamp-2 text-xs leading-relaxed text-text-secondary">{description}</p>
          )}
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-text-muted">
            {categoryName && (
              <Badge variant="info" size="sm">
                {categoryName}
              </Badge>
            )}
            {status && <StatusBadge status={status} />}
            {location && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} aria-hidden="true" />
                {location}
              </span>
            )}
            {typeof offerCount === "number" && (
              <span className="inline-flex items-center gap-1">
                <FileText size={12} aria-hidden="true" />
                {offerCount.toLocaleString("fa-IR")} پیشنهاد
              </span>
            )}
            {createdAt && (
              <span className="inline-flex items-center gap-1">
                <Clock size={12} aria-hidden="true" />
                {formatRelativeTime(createdAt)}
              </span>
            )}
          </div>
          {footer && <div className="mt-2.5">{footer}</div>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {budget && <div className="num-tabular text-left text-xs font-bold text-success">{budget}</div>}
          <ChevronLeft size={16} className="text-text-faint" aria-hidden="true" />
        </div>
      </div>
    </Link>
  );
}
