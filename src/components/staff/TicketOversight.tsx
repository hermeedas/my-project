"use client";

// ─── KARIXO TICKET OVERSIGHT DASHBOARD (SUPERVISOR) ────────────────────────
// The supervisory layer over the support organisation. Mounted at
//   /super-admin/tickets   (the super admin's centre of control)
//   /admin/tickets/oversight (the same view inside the admin panel)
//
// It answers four questions a supervisor actually has, in this order:
//   1. Is anything on fire?      → SLA breached / due soon / important &
//                                  unowned, plus the concrete escalation list
//   2. Is the work distributed?  → per-agent load share, replies, breaches
//   3. Is the queue ageing?      → unassigned ageing buckets + median age
//   4. Who is working?           → the ticket event ledger per agent
//
// Everything comes from `/api/staff/tickets/oversight`, which is computed from
// the ticket tables on every request — this component never invents or caches a
// number. Read-only by design: the supervisor's actions (claim, assign, resolve)
// live in the desk workspace, which every row links into.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Clock,
  Inbox,
  RefreshCcw,
  ShieldAlert,
  Timer,
  UserCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { KpiCard } from "@/components/staff/KpiCard";
import { TicketHistoryTimeline, type TicketHistoryEvent } from "@/components/tickets/TicketHistory";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";

interface OversightPayload {
  generatedAt: string;
  windowDays: number;
  totals: {
    all: number;
    active: number;
    unassigned: number;
    breached: number;
    dueSoon: number;
    createdInWindow: number;
    resolvedInWindow: number;
    slaMetRate: number | null;
    avgFirstResponseMinutes: number | null;
    unassignedMedianAgeMinutes: number | null;
  };
  statusMix: Array<{ status: string; label: string; count: number }>;
  teams: Array<{
    team: string;
    label: string;
    active: number;
    unassigned: number;
    breached: number;
    resolvedInWindow: number;
  }>;
  agents: Array<{
    userId: string;
    name: string | null;
    role: string;
    isActive: boolean;
    active: number;
    totalAssigned: number;
    resolvedInWindow: number;
    repliesInWindow: number;
    breached: number;
    avgFirstResponseMinutes: number | null;
    lastActivityAt: string | null;
    loadShare: number;
  }>;
  ageing: Array<{ bucket: string; label: string; count: number }>;
  escalations: Array<{
    id: string;
    subject: string;
    status: string;
    statusLabel: string;
    priority: string;
    category: string;
    categoryLabel: string;
    categoryIcon: string;
    team: string;
    sla: string;
    slaDueAt: string | null;
    createdAt: string;
    ageMinutes: number;
    requester: string | null;
    assignee: string | null;
    reason: string;
  }>;
  activity: {
    byType: Array<{ type: string; count: number }>;
    feed: Array<TicketHistoryEvent & { ticketId: string; subject: string | null }>;
    actors: Array<{
      actorId: string;
      name: string | null;
      role: string | null;
      replies: number;
      internalNotes: number;
      assignments: number;
      lastActiveAt: string | null;
    }>;
  };
}

const ROLE_LABEL: Record<string, string> = {
  support_agent: "پشتیبان",
  moderator: "ناظر",
  financial_manager: "مدیر مالی",
  admin: "مدیر",
  super_admin: "مدیر ارشد",
};

const PRIORITY_LABEL: Record<string, string> = {
  urgent: "فوری",
  high: "بالا",
  normal: "عادی",
  low: "کم",
};

const PRIORITY_TONE: Record<string, "danger" | "warning" | "info" | "default"> = {
  urgent: "danger",
  high: "warning",
  normal: "info",
  low: "default",
};

const WINDOWS = [
  { days: 1, label: "۲۴ ساعت" },
  { days: 7, label: "۷ روز" },
  { days: 30, label: "۳۰ روز" },
];

function fa(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Number(n).toLocaleString("fa-IR");
}

/** "۳ ساعت و ۱۲ دقیقه" — an age a human can act on at a glance. */
function humanAge(minutes: number): string {
  if (minutes < 60) return `${fa(minutes)} دقیقه`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${fa(hours)} ساعت`;
  return `${fa(Math.floor(hours / 24))} روز`;
}

export function TicketOversight({ queueHref = "/support/desk/tickets" }: { queueHref?: string }) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<OversightPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (options.silent) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/staff/tickets/oversight?days=${days}`, {
          headers: authHeaders(),
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok) {
          setError(payload?.message || "خطا در دریافت گزارش نظارتی");
          return;
        }
        setData(payload.data as OversightPayload);
      } catch {
        setError("ارتباط با سرور برقرار نشد");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Live surface: keep the supervision view current without a manual refresh.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load({ silent: true });
    };
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const totals = data?.totals;
  const maxTeamActive = Math.max(1, ...(data?.teams.map((team) => team.active) ?? [1]));
  const maxAgeing = Math.max(1, ...(data?.ageing.map((bucket) => bucket.count) ?? [1]));

  return (
    <div className="space-y-6 font-sans">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {WINDOWS.map((option) => (
            <button
              key={option.days}
              type="button"
              onClick={() => setDays(option.days)}
              aria-pressed={days === option.days}
              className={`rounded-xl border px-3 py-1.5 text-[11px] font-bold transition-colors ${
                days === option.days
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-surface text-text-muted hover:text-text"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {data && (
            <span className="text-[10px] text-text-muted">
              آخرین محاسبه: {formatRelativeTime(data.generatedAt)}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={() => void load({ silent: true })} loading={refreshing}>
            <RefreshCcw size={13} />
            به‌روزرسانی
          </Button>
          <Link href={queueHref as never}>
            <Button variant="outline" size="sm">
              <ArrowLeft size={13} />
              صف کامل تیکت‌ها
            </Button>
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      ) : error ? (
        <div className="surface-card flex flex-wrap items-center gap-3 p-5">
          <AlertTriangle size={18} className="text-danger" aria-hidden="true" />
          <p className="flex-1 text-sm font-bold text-text">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            تلاش مجدد
          </Button>
        </div>
      ) : !data || !totals ? (
        <EmptyState
          icon={<Inbox size={30} />}
          title="گزارشی برای نمایش نیست"
          description="به‌محض ثبت اولین تیکت، این داشبورد پر می‌شود."
        />
      ) : (
        <>
          {/* 1 · Is anything on fire? */}
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
              <ShieldAlert size={16} className="text-danger" aria-hidden="true" />
              وضعیت فوری صف
            </h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <KpiCard
                label="مهلت پاسخ گذشته (SLA)"
                value={fa(totals.breached)}
                tone={totals.breached > 0 ? "red" : "green"}
                icon={<ShieldAlert size={16} />}
                hint="اولین پاسخ هنوز ارسال نشده و سررسید گذشته است"
              />
              <KpiCard
                label="نزدیک سررسید (کمتر از ۱ ساعت)"
                value={fa(totals.dueSoon)}
                tone={totals.dueSoon > 0 ? "amber" : "green"}
                icon={<Timer size={16} />}
                hint="هنوز پاسخ داده نشده و مهلت نزدیک است"
              />
              <KpiCard
                label="تیکت‌های بدون صاحب"
                value={fa(totals.unassigned)}
                tone={totals.unassigned > 0 ? "amber" : "green"}
                icon={<UserCheck size={16} />}
                hint={
                  totals.unassignedMedianAgeMinutes !== null
                    ? `میانه انتظار: ${humanAge(totals.unassignedMedianAgeMinutes)}`
                    : "همه تیکت‌ها صاحب دارند"
                }
              />
              <KpiCard
                label="تیکت‌های فعال"
                value={fa(totals.active)}
                tone="blue"
                icon={<Clock size={16} />}
                hint={`از مجموع ${fa(totals.all)} تیکت`}
              />
            </div>
          </section>

          {/* 2 · Performance of the window */}
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
              <BarChart3 size={16} className="text-accent" aria-hidden="true" />
              عملکرد پشتیبانی در {WINDOWS.find((w) => w.days === days)?.label ?? `${fa(days)} روز`}
            </h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <KpiCard
                label="نرخ پاسخ در محدوده SLA"
                value={totals.slaMetRate === null ? "—" : `${fa(totals.slaMetRate)}٪`}
                tone={
                  totals.slaMetRate === null ? "blue" : totals.slaMetRate >= 90 ? "green" : totals.slaMetRate >= 70 ? "amber" : "red"
                }
                icon={<CheckCircle2 size={16} />}
                hint="سهم پاسخ‌های اولیه‌ای که پیش از سررسید ثبت شده‌اند"
              />
              <KpiCard
                label="میانگین زمان پاسخ اولیه"
                value={
                  totals.avgFirstResponseMinutes === null
                    ? "—"
                    : humanAge(totals.avgFirstResponseMinutes)
                }
                tone="purple"
                icon={<Timer size={16} />}
                hint="از ثبت تیکت تا اولین پاسخ عمومی کارشناس"
              />
              <KpiCard
                label="تیکت‌های ثبت‌شده"
                value={fa(totals.createdInWindow)}
                tone="blue"
                icon={<Inbox size={16} />}
              />
              <KpiCard
                label="حل/بسته‌شده"
                value={fa(totals.resolvedInWindow)}
                tone="green"
                icon={<CheckCircle2 size={16} />}
              />
            </div>

            {/* status mix */}
            <div className="mt-3 flex flex-wrap gap-2">
              {data.statusMix.map((item) => (
                <span
                  key={item.status}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 py-1 text-[11px] text-text-secondary"
                >
                  {item.label}
                  <span className="num-tabular font-bold text-text">{fa(item.count)}</span>
                </span>
              ))}
            </div>
          </section>

          {/* 3 · Escalations: the tickets a supervisor must look at today */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-text">
                <AlertTriangle size={16} className="text-warning" aria-hidden="true" />
                نیازمند تصمیم مدیر
              </h2>
              <span className="text-[11px] text-text-muted">
                {fa(data.escalations.length)} مورد — تیکت مهمِ بدون صاحب یا با مهلت گذشته
              </span>
            </div>

            {data.escalations.length === 0 ? (
              <div className="surface-card flex items-center gap-3 p-5">
                <CheckCircle2 size={18} className="text-success" aria-hidden="true" />
                <p className="text-xs text-text-secondary">
                  هیچ تیکتی نیازمند مداخله فوری نیست؛ صف در وضعیت سالم قرار دارد.
                </p>
              </div>
            ) : (
              <ul className="space-y-2">
                {data.escalations.map((ticket) => (
                  <li
                    key={ticket.id}
                    className="surface-card surface-card-hover flex flex-wrap items-center justify-between gap-3 p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <Badge variant={PRIORITY_TONE[ticket.priority] ?? "default"} size="sm">
                          {PRIORITY_LABEL[ticket.priority] ?? ticket.priority}
                        </Badge>
                        <Badge variant={ticket.sla === "breached" ? "danger" : "warning"} size="sm">
                          {ticket.sla === "breached" ? "SLA گذشته" : "بدون صاحب"}
                        </Badge>
                        <span className="text-[11px] text-text-muted">
                          <span aria-hidden="true">{ticket.categoryIcon}</span> {ticket.categoryLabel}
                        </span>
                      </div>
                      <p className="truncate text-xs font-bold text-text">{ticket.subject}</p>
                      <p className="mt-0.5 text-[10px] text-text-muted">
                        {ticket.requester ?? "کاربر"} · {ticket.reason} · {humanAge(ticket.ageMinutes)} در صف
                        {ticket.assignee ? ` · کارشناس: ${ticket.assignee}` : ""}
                      </p>
                    </div>
                    <Link href={`${queueHref}?ticket=${ticket.id}` as never}>
                      <Button variant="outline" size="sm">
                        بررسی در صف
                      </Button>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 4 · Distribution: teams + agents */}
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="surface-card p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
                <Users size={16} className="text-accent" aria-hidden="true" />
                توزیع بین تیم‌ها
              </h2>
              <ul className="space-y-2.5">
                {data.teams.length === 0 && (
                  <li className="text-xs text-text-muted">تیکتی ثبت نشده است.</li>
                )}
                {data.teams.map((team) => (
                  <li key={team.team}>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="font-bold text-text">{team.label}</span>
                      <span className="num-tabular text-text-muted">
                        فعال {fa(team.active)} · بدون صاحب {fa(team.unassigned)} · SLA{" "}
                        {fa(team.breached)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-active">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.round((team.active / maxTeamActive) * 100)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="surface-card p-4">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
                <Clock size={16} className="text-warning" aria-hidden="true" />
                عمر تیکت‌های بدون صاحب
              </h2>
              <ul className="space-y-2.5">
                {data.ageing.map((bucket) => (
                  <li key={bucket.bucket}>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="text-text-secondary">{bucket.label}</span>
                      <span className="num-tabular font-bold text-text">{fa(bucket.count)}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-active">
                      <div
                        className={`h-full rounded-full ${
                          bucket.bucket === "over24h"
                            ? "bg-danger"
                            : bucket.bucket === "4to24h"
                              ? "bg-warning"
                              : "bg-success"
                        }`}
                        style={{ width: `${Math.round((bucket.count / maxAgeing) * 100)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[10px] leading-relaxed text-text-faint">
                هر تیکتی که بیش از ۲۴ ساعت بدون صاحب بماند، به‌صورت خودکار در فهرست «نیازمند تصمیم
                مدیر» نیز دیده می‌شود.
              </p>
            </div>
          </section>

          {/* 5 · Fairness: who is carrying what */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-text">
                <Users size={16} className="text-success" aria-hidden="true" />
                بار کاری و عملکرد کارشناسان
              </h2>
              <span className="text-[11px] text-text-muted">
                توزیع عادلانه = سهم نزدیک به یکدیگر · پاسخ به‌موقع = بدون نقض SLA
              </span>
            </div>

            <div className="surface-card overflow-x-auto">
              <table className="w-full min-w-[680px] text-right text-[11px]">
                <thead className="border-b border-border text-text-muted">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">کارشناس</th>
                    <th className="px-3 py-2.5 font-medium">نقش</th>
                    <th className="px-3 py-2.5 font-medium">فعال</th>
                    <th className="px-3 py-2.5 font-medium">سهم از صف</th>
                    <th className="px-3 py-2.5 font-medium">پاسخ در بازه</th>
                    <th className="px-3 py-2.5 font-medium">حل‌شده</th>
                    <th className="px-3 py-2.5 font-medium">نقض SLA</th>
                    <th className="px-3 py-2.5 font-medium">میانگین پاسخ</th>
                    <th className="px-3 py-2.5 font-medium">آخرین فعالیت</th>
                  </tr>
                </thead>
                <tbody>
                  {data.agents.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-6 text-center text-text-muted">
                        کارشناس واجد شرایطی برای تخصیص تیکت وجود ندارد.
                      </td>
                    </tr>
                  )}
                  {data.agents.map((agent) => (
                    <tr key={agent.userId} className="border-b border-border/60 last:border-0">
                      <td className="px-3 py-2.5 font-bold text-text">
                        {agent.name ?? "بدون نام"}
                        {!agent.isActive && <span className="mr-1 text-danger">(غیرفعال)</span>}
                      </td>
                      <td className="px-3 py-2.5 text-text-muted">
                        {ROLE_LABEL[agent.role] ?? agent.role}
                      </td>
                      <td className="num-tabular px-3 py-2.5 text-text">{fa(agent.active)}</td>
                      <td className="px-3 py-2.5">
                        <span className="sr-only">سهم این کارشناس از صف</span>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-active">
                            <div
                              className={`h-full rounded-full ${
                                agent.loadShare > 40 ? "bg-danger" : agent.loadShare > 25 ? "bg-warning" : "bg-success"
                              }`}
                              style={{ width: `${Math.min(100, Math.round(agent.loadShare * 2))}%` }}
                            />
                          </div>
                          <span className="num-tabular text-text-muted">{fa(agent.loadShare)}٪</span>
                        </div>
                      </td>
                      <td className="num-tabular px-3 py-2.5 text-text-secondary">{fa(agent.repliesInWindow)}</td>
                      <td className="num-tabular px-3 py-2.5 text-text-secondary">{fa(agent.resolvedInWindow)}</td>
                      <td className="num-tabular px-3 py-2.5">
                        <span className={agent.breached > 0 ? "font-bold text-danger" : "text-text-muted"}>
                          {fa(agent.breached)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-text-muted">
                        {agent.avgFirstResponseMinutes === null
                          ? "—"
                          : humanAge(agent.avgFirstResponseMinutes)}
                      </td>
                      <td className="px-3 py-2.5 text-text-muted">
                        {agent.lastActivityAt ? formatRelativeTime(agent.lastActivityAt) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 6 · The ledger feed */}
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="surface-card p-4">
              <h2 className="mb-3 text-sm font-bold text-text">آخرین رویدادهای تیکت‌ها</h2>
              <div className="max-h-[360px] overflow-y-auto pr-1">
                <TicketHistoryTimeline
                  events={data.activity.feed}
                  showInternal
                  emptyDescription="در این بازه رویدادی ثبت نشده است."
                />
              </div>
            </div>

            <div className="surface-card p-4">
              <h2 className="mb-3 text-sm font-bold text-text">فعالیت کارشناسان (سوابق)</h2>
              {data.activity.actors.length === 0 ? (
                <p className="text-xs text-text-muted">در این بازه فعالیتی ثبت نشده است.</p>
              ) : (
                <ul className="space-y-2">
                  {data.activity.actors.map((actor) => (
                    <li
                      key={actor.actorId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-bold text-text">
                          {actor.name ?? "بدون نام"}
                        </p>
                        <p className="text-[10px] text-text-muted">
                          {ROLE_LABEL[actor.role ?? ""] ?? actor.role ?? "—"}
                          {actor.lastActiveAt ? ` · ${formatRelativeTime(actor.lastActiveAt)}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[10px] text-text-muted">
                        <span className="rounded-lg bg-success/10 px-1.5 py-0.5 text-success">
                          پاسخ {fa(actor.replies)}
                        </span>
                        <span className="rounded-lg bg-warning/10 px-1.5 py-0.5 text-warning">
                          یادداشت {fa(actor.internalNotes)}
                        </span>
                        <span className="rounded-lg bg-accent/10 px-1.5 py-0.5 text-accent">
                          ارجاع {fa(actor.assignments)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {data.activity.byType.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {data.activity.byType.map((item) => (
                    <span
                      key={item.type}
                      className="rounded-lg border border-border bg-surface px-2 py-0.5 text-[10px] text-text-muted"
                    >
                      {item.type}: <span className="num-tabular font-bold text-text">{fa(item.count)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          <p className="text-[10px] text-text-faint">
            این گزارش از خود جداول تیکت و سوابق تیکت محاسبه می‌شود (بدون مقدار ذخیره‌شده)؛ آخرین
            محاسبه: {formatJalaliDateTime(data.generatedAt)}.
          </p>
        </>
      )}
    </div>
  );
}
