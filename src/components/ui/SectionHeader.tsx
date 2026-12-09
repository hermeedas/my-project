import type { ReactNode } from "react";
import Link from "next/link";

interface SectionHeaderProps {
  icon?: ReactNode;
  title: string;
  href?: string;
  hrefLabel?: string;
  extra?: ReactNode;
}

export function SectionHeader({
  icon,
  title,
  href,
  hrefLabel = "مشاهده همه",
  extra,
}: SectionHeaderProps) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex min-w-0 items-center gap-2 text-base font-bold text-text">
        {icon && <span className="shrink-0 text-accent">{icon}</span>}
        <span className="truncate">{title}</span>
      </h2>
      <div className="flex shrink-0 items-center gap-3">
        {extra}
        {href && (
          <Link
            href={href as never}
            className="text-xs font-bold text-accent-bright transition-colors hover:text-accent-bright/80"
          >
            {hrefLabel}
          </Link>
        )}
      </div>
    </div>
  );
}
