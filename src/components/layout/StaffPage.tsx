import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";

const widths = {
  "3xl": "max-w-3xl",
  "4xl": "max-w-4xl",
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
  full: "max-w-[1600px]",
} as const;

interface StaffPageProps {
  children: ReactNode;
  title: string;
  backHref?: string;
  backLabel?: string;
  maxWidth?: keyof typeof widths;
  actions?: ReactNode;
}

export function StaffPage({
  children,
  title,
  backHref = "/admin/dashboard",
  backLabel = "پنل مدیریت",
  maxWidth = "6xl",
  actions,
}: StaffPageProps) {
  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur-xl">
        <div className={`mx-auto flex h-14 items-center justify-between gap-3 px-4 sm:px-6 ${widths[maxWidth]}`}>
          <div className="flex min-w-0 items-center gap-3">
            <KarixoBrandLink size={28} />
            <span className="text-border-light">|</span>
            <Link
              href={backHref as never}
              className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-text-muted transition-colors hover:text-text"
            >
              <ArrowRight size={14} aria-hidden="true" />
              {backLabel}
            </Link>
            <span className="text-border-light">|</span>
            <h1 className="truncate text-sm font-bold text-text">{title}</h1>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      </header>
      <main
        id="main-content"
        className={`mx-auto w-full min-w-0 flex-1 space-y-5 px-4 py-6 sm:px-6 ${widths[maxWidth]}`}
      >
        {children}
      </main>
    </div>
  );
}
