import type { ReactNode } from "react";
import Link from "next/link";
import { BadgeCheck, Briefcase, MapPin, Star } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { HighlightMatch } from "@/components/ui/HighlightMatch";
import { formatToman } from "@/core/utils/jalali";

interface SpecialistCardProps {
  href: string;
  name: string;
  rating?: number | null;
  totalReviews?: number;
  completedJobs?: number;
  skills?: string[];
  bio?: string | null;
  verified?: boolean;
  trustScore?: number;
  location?: string;
  basePrice?: number | null;
  available?: boolean;
  highlightQuery?: string;
  action?: ReactNode;
  onClick?: () => void;
  compact?: boolean;
}

export function SpecialistCard({
  href,
  name,
  rating,
  totalReviews = 0,
  completedJobs = 0,
  skills = [],
  bio,
  verified = true,
  trustScore,
  location,
  basePrice,
  available = true,
  highlightQuery,
  action,
  onClick,
  compact = false,
}: SpecialistCardProps) {
  const ratingLabel =
    rating != null ? rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 }) : "—";

  return (
    <article className="surface-card surface-card-hover card-lift flex h-full flex-col p-5">
      <div className="mb-3 flex items-start gap-3">
        <Avatar alt={name} fallback={name} size={compact ? "md" : "lg"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-bold text-text">
              {highlightQuery ? <HighlightMatch text={name} query={highlightQuery} /> : name}
            </h3>
            {verified && <BadgeCheck size={14} className="shrink-0 text-success" aria-label="تایید شده" />}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <span className="inline-flex items-center gap-1 text-warning">
              <Star size={11} className="fill-warning" aria-hidden="true" />
              <span className="num-tabular">{ratingLabel}</span>
            </span>
            {totalReviews > 0 && <span>({totalReviews.toLocaleString("fa-IR")} نظر)</span>}
          </div>
        </div>
      </div>

      {!compact && bio && (
        <p className="mb-3 line-clamp-2 min-h-[2.5em] text-xs leading-relaxed text-text-secondary">{bio}</p>
      )}

      {skills.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {skills.slice(0, compact ? 2 : 3).map((skill) => (
            <Badge key={skill} variant="default" size="sm">
              {highlightQuery ? <HighlightMatch text={skill} query={highlightQuery} /> : skill}
            </Badge>
          ))}
        </div>
      )}

      <div className="mt-auto space-y-3">
        <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1">
            <Briefcase size={12} aria-hidden="true" />
            {completedJobs.toLocaleString("fa-IR")} پروژه
          </span>
          {trustScore != null && (
            <span className="inline-flex items-center gap-1 text-success">
              <BadgeCheck size={12} aria-hidden="true" />
              {trustScore.toLocaleString("fa-IR")} اعتماد
            </span>
          )}
          {location && (
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <MapPin size={12} aria-hidden="true" />
              {highlightQuery ? <HighlightMatch text={location} query={highlightQuery} /> : location}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between text-xs">
          {basePrice != null ? (
            <span className="text-text-secondary">از {formatToman(basePrice)}</span>
          ) : (
            <span />
          )}
          {available && (
            <span className="inline-flex items-center gap-1 text-success">
              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
              آماده همکاری
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={href as never}
            onClick={onClick}
            className="flex min-h-10 flex-1 items-center justify-center rounded-xl border border-border px-4 text-sm font-medium text-text-secondary transition-colors hover:border-accent/40 hover:bg-accent/5 hover:text-accent"
          >
            مشاهده پروفایل
          </Link>
          {action}
        </div>
      </div>
    </article>
  );
}
