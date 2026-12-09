"use client";

// ─── SHARED TICKET HISTORY TIMELINE ────────────────────────────────────────
// One renderer for "what happened to this ticket", used by:
//   • the customer thread   (/support/[id])   → public rows only
//   • the support desk      (/support/desk)   → all rows
//   • the admin workspace   (/admin/tickets)  → all rows
//   • the oversight feed    (/super-admin/tickets)
//
// The filtering is NOT done here: the API decides what a viewer may read
// (`visibility` is written at mutation time), so a component bug can never
// reveal an internal note to a customer.
//
// Visual language: a vertical rail with a dot per event, exactly like the
// activity log the rest of the panels already use.

import {
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  StickyNote,
  Tag,
  Ticket,
  UserCheck,
} from "lucide-react";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";
import { EmptyState } from "@/components/ui/EmptyState";

export interface TicketHistoryEvent {
  id: string;
  type: string;
  label: string;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  visibility: string;
  actor: { id: string; name: string | null; role: string | null } | null;
  createdAt: string;
}

/** Icon + tone per event type (shared, so one event never looks like two). */
function iconFor(type: string) {
  switch (type) {
    case "created":
      return { Icon: Ticket, className: "text-accent" };
    case "assigned":
      return { Icon: UserCheck, className: "text-info" };
    case "claimed":
      return { Icon: UserCheck, className: "text-info" };
    case "released":
      return { Icon: ArrowLeftRight, className: "text-warning" };
    case "status":
      return { Icon: CheckCircle2, className: "text-success" };
    case "priority":
      return { Icon: Tag, className: "text-warning" };
    case "category":
      return { Icon: Tag, className: "text-accent" };
    case "team":
      return { Icon: ArrowLeftRight, className: "text-accent" };
    case "reply":
      return { Icon: MessageSquare, className: "text-success" };
    case "internal_note":
      return { Icon: StickyNote, className: "text-warning" };
    case "sla_breached":
      return { Icon: ShieldAlert, className: "text-danger" };
    case "reopened":
      return { Icon: RotateCcw, className: "text-warning" };
    default:
      return { Icon: Clock, className: "text-text-muted" };
  }
}

const ROLE_LABEL: Record<string, string> = {
  client: "کاربر",
  specialist: "متخصص",
  support_agent: "پشتیبان",
  moderator: "ناظر",
  financial_manager: "مدیر مالی",
  admin: "مدیر",
  super_admin: "مدیر ارشد",
  system: "سیستم",
};

export function TicketHistoryTimeline({
  events,
  /** Staff can see internal rows; a customer view never receives them. */
  showInternal = false,
  className = "",
  emptyDescription = "هنوز رویدادی برای این تیکت ثبت نشده است.",
}: {
  events: TicketHistoryEvent[];
  showInternal?: boolean;
  className?: string;
  emptyDescription?: string;
}) {
  const visible = showInternal ? events : events.filter((event) => event.visibility === "public");

  if (visible.length === 0) {
    return (
      <EmptyState
        icon={<Clock size={26} />}
        title="سابقه‌ای ثبت نشده"
        description={emptyDescription}
      />
    );
  }

  return (
    <ol className={`relative space-y-0 ${className}`}>
      {visible.map((event, index) => {
        const { Icon, className: iconClass } = iconFor(event.type);
        const internal = event.visibility !== "public";
        const actorLabel = event.actor?.name ?? (event.actor?.role ? ROLE_LABEL[event.actor.role] : null);

        return (
          <li key={event.id} className="relative flex gap-3 pb-3 last:pb-0">
            {/* rail */}
            {index < visible.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute right-[13px] top-7 h-full w-px bg-border"
              />
            )}
            <span
              className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                internal
                  ? "border-amber-500/40 bg-amber-500/10"
                  : "border-border bg-surface-muted"
              }`}
            >
              <Icon size={13} className={internal ? "text-amber-400" : iconClass} aria-hidden="true" />
            </span>

            <div className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <p className="text-[11px] font-bold text-text">{event.label}</p>
                <span className="text-[10px] text-text-muted" title={formatJalaliDateTime(event.createdAt)}>
                  {formatRelativeTime(event.createdAt)}
                </span>
              </div>

              {actorLabel && (
                <p className="mt-0.5 text-[10px] text-text-muted">
                  توسط {actorLabel}
                  {internal && <span className="mr-1 text-amber-400">· داخلی</span>}
                </p>
              )}

              {event.note && (
                <p className="mt-1 whitespace-pre-wrap rounded-lg bg-surface-muted px-2 py-1 text-[10px] leading-relaxed text-text-secondary">
                  {event.note}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
