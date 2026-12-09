"use client";

// ─── SUPPORT DESK · WORK DASHBOARD ─────────────────────────────────────────
// The support agent's landing page: a *briefing*, not a second queue.
//
//   • my day        → the tickets on my desk, the riskiest first
//   • shared pool   → unowned tickets, with a one-click «برداشتن» that really
//                     claims them (the same PATCH the workspace uses)
//   • at risk       → first-response deadline passed or about to pass
//   • team load     → everyone's open load, so the distribution is visible
//
// Every number and every action here comes from the same staff API the queue
// workspace uses (`/api/staff/tickets`), so the two surfaces can never disagree.
// The heavy work (thread, internal notes, status changes, history) happens in
// `/support/desk/tickets`, which each row deep-links into with `?ticket=<id>`.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  RefreshCcw,
  ShieldAlert,
  Timer,
  Ticket,
  UserCheck,
  Users,
} from "lucide-react";
import { RolePanelShell, type PanelNavItem } from "@/components/staff/RolePanelShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";

const QUEUE = "/support/desk/tickets";

const navItems: PanelNavItem[] = [
  { href: "/support/desk", label: "میز کار پشتیبانی", icon: <LayoutDashboard size={18} /> },
  { href: QUEUE, label: "صف و بررسی تیکت‌ها", icon: <Ticket size={18} /> },
  { href: "/admin/tickets", label: "همه تیکت‌ها", icon: <Inbox size={18} /> },
  { href: "/chat", label: "گفتگوها", icon: <MessageSquare size={18} /> },
];

type SlaState = "on_track" | "due_soon" | "breached" | "met" | "none";

interface TicketRow {
  id: string;
  subject: string;
  status: string;
  statusLabel: string;
  priority: string;
  priorityLabel: string;
  category: string;
  categoryLabel: string;
  categoryIcon: string;
  createdAt: string;
  lastMessageAt: string | null;
  sla: SlaState;
  slaDueAt: string | null;
  unread: boolean;
  requester: { id: string; name: string | null; role: string } | null;
  assignee: { id: string; name: string | null } | null;
}

interface Stats {
  total: number;
  open: number;
  inProgress: number;
  waitingUser: number;
  resolved: number;
  closed: number;
  unassigned: number;
  mine: number;
  overdue: number;
  dueSoon: number;
  avgFirstResponseMinutes: number | null;
}

interface AgentLoad {
  userId: string;
  firstName: string | null;
  lastName: string | null;
  role: string;
  openCount: number;
  weight: number;
  lastAssignedAt: string | null;
}

const SLA_META: Record<SlaState, { label: string; tone: "default" | "success" | "warning" | "danger" | "info" }> = {
  on_track: { label: "روی زمان", tone: "success" },
  due_soon: { label: "نزدیک سررسید", tone: "warning" },
  breached: { label: "نقض SLA", tone: "danger" },
  met: { label: "پاسخ داده شد", tone: "info" },
  none: { label: "بدون مهلت", tone: "default" },
};

const PRIORITY_TONE: Record<string, "danger" | "warning" | "info" | "default"> = {
  urgent: "danger",
  high: "warning",
  normal: "info",
  low: "default",
};

function fa(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Number(n).toLocaleString("fa-IR");
}

function agentName(agent: AgentLoad): string {
  const full = `${agent.firstName ?? ""} ${agent.lastName ?? ""}`.trim();
  return full || "کارشناس";
}

export default function SupportDeskPage() {
  const [mine, setMine] = useState<TicketRow[]>([]);
  const [pool, setPool] = useState<TicketRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [workload, setWorkload] = useState<AgentLoad[]>([]);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (options: { silent?: boolean } = {}) => {
    if (options.silent) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const headers = authHeaders();
      const [mineRes, poolRes] = await Promise.all([
        fetch(`/api/staff/tickets?assignment=me&limit=50`, { headers, cache: "no-store" }),
        fetch(`/api/staff/tickets?assignment=unassigned&limit=20`, { headers, cache: "no-store" }),
      ]);

      const minePayload = await mineRes.json();
      const poolPayload = await poolRes.json();

      if (!mineRes.ok) {
        setError(minePayload?.message || "خطا در دریافت تیکت‌های شما");
        return;
      }

      setMine((minePayload.data?.tickets ?? []) as TicketRow[]);
      setStats((minePayload.data?.stats ?? null) as Stats | null);
      setWorkload((minePayload.data?.workload ?? []) as AgentLoad[]);
      setViewerId(minePayload.data?.viewer?.id ?? null);

      if (poolRes.ok) {
        setPool((poolPayload.data?.tickets ?? []) as TicketRow[]);
      }
    } catch {
      setError("ارتباط با سرور برقرار نشد");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A desk is a live surface: refresh quietly while the tab is visible.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load({ silent: true });
    };
    const id = window.setInterval(tick, 45_000);
    return () => window.clearInterval(id);
  }, [load]);

  const claim = async (ticketId: string) => {
    setClaiming(ticketId);
    playClickTick();
    try {
      const res = await fetch(`/api/staff/tickets/${ticketId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "claim" }),
      });
      const payload = await res.json();
      if (!res.ok) {
        showToast("error", payload?.message || "برداشتن تیکت ناموفق بود");
        return;
      }
      playSuccessChime();
      showToast("success", "تیکت به میز کار شما منتقل شد");
      await load({ silent: true });
    } catch {
      showToast("error", "ارتباط با سرور برقرار نشد");
    } finally {
      setClaiming(null);
    }
  };

  const atRisk = useMemo(
    () => mine.filter((ticket) => ticket.sla === "breached" || ticket.sla === "due_soon"),
    [mine]
  );

  const worstFirst = useMemo(() => {
    const rank: Record<SlaState, number> = { breached: 0, due_soon: 1, on_track: 2, met: 3, none: 4 };
    return [...mine].sort((a, b) => {
      const diff = rank[a.sla] - rank[b.sla];
      if (diff !== 0) return diff;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  }, [mine]);

  const maxLoad = Math.max(1, ...workload.map((agent) => agent.openCount));

  return (
    <RolePanelShell
      roleKey="support_agent"
      roleLabel="پشتیبان"
      title="میز کار پشتیبانی"
      subtitle="بریفینگ روزانه: تیکت‌های من، صف مشترک و موارد در معرض خطر"
      navItems={navItems}
      accent="blue"
    >
      <ToastContainer />

      <div className="space-y-6 font-sans">
        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <UserCheck size={14} aria-hidden="true" />
            {mine.length > 0
              ? `${fa(mine.length)} تیکت روی میز شما — پرخطرترین‌ها بالا هستند`
              : "در حال حاضر تیکتی روی میز شما نیست"}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void load({ silent: true })} loading={refreshing}>
              <RefreshCcw size={13} />
              به‌روزرسانی
            </Button>
            <Link href={QUEUE as never}>
              <Button variant="primary" size="sm">
                ورود به صف و بررسی تیکت‌ها
                <ArrowLeft size={13} className="mr-1" aria-hidden="true" />
              </Button>
            </Link>
          </div>
        </div>

        {error && (
          <div className="surface-card flex flex-wrap items-center gap-3 p-4">
            <AlertTriangle size={17} className="text-danger" aria-hidden="true" />
            <p className="flex-1 text-xs font-bold text-text">{error}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              تلاش مجدد
            </Button>
          </div>
        )}

        {/* Snapshot */}
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
            <Clock size={16} className="text-accent" aria-hidden="true" />
            وضعیت لحظه‌ای
          </h2>
          {loading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-20 w-full rounded-2xl" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Snapshot label="تیکت‌های من (فعال)" value={fa(stats?.mine)} icon={<UserCheck size={15} />} tone="text-accent" />
              <Snapshot
                label="بدون صاحب در صف"
                value={fa(stats?.unassigned)}
                icon={<Users size={15} />}
                tone={(stats?.unassigned ?? 0) > 0 ? "text-warning" : "text-success"}
              />
              <Snapshot
                label="نقض مهلت پاسخ"
                value={fa(stats?.overdue)}
                icon={<ShieldAlert size={15} />}
                tone={(stats?.overdue ?? 0) > 0 ? "text-danger" : "text-success"}
              />
              <Snapshot
                label="نزدیک سررسید"
                value={fa(stats?.dueSoon)}
                icon={<Timer size={15} />}
                tone={(stats?.dueSoon ?? 0) > 0 ? "text-warning" : "text-success"}
              />
            </div>
          )}
        </section>

        {/* At risk */}
        {!loading && atRisk.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
              <ShieldAlert size={16} className="text-danger" aria-hidden="true" />
              نیازمند پاسخ فوری از میز شما ({fa(atRisk.length)})
            </h2>
            <ul className="space-y-2">
              {atRisk.map((ticket) => (
                <TicketLine key={ticket.id} ticket={ticket} />
              ))}
            </ul>
          </section>
        )}

        {/* My queue */}
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-text">
              <Ticket size={16} className="text-accent" aria-hidden="true" />
              تیکت‌های من
            </h2>
            <Link href={`${QUEUE}?assignment=me` as never} className="text-[11px] text-accent hover:underline">
              مشاهده در صف کامل
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-16 w-full rounded-2xl" />
              ))}
            </div>
          ) : worstFirst.length === 0 ? (
            <div className="surface-card p-4">
              <EmptyState
                icon={<Inbox size={28} />}
                title="میز کار شما خالی است"
                description="تیکتی را از صف مشترک بردارید یا منتظر ارجاع خودکار بمانید."
              />
            </div>
          ) : (
            <ul className="space-y-2">
              {worstFirst.map((ticket) => (
                <TicketLine key={ticket.id} ticket={ticket} />
              ))}
            </ul>
          )}
        </section>

        {/* Shared pool */}
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-text">
              <Users size={16} className="text-warning" aria-hidden="true" />
              صف مشترک (بدون صاحب)
            </h2>
            <span className="text-[11px] text-text-muted">
              برداشتن تیکت آن را به میز شما منتقل می‌کند و وضعیت را «در حال بررسی» می‌گذارد
            </span>
          </div>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 2 }).map((_, index) => (
                <Skeleton key={index} className="h-16 w-full rounded-2xl" />
              ))}
            </div>
          ) : pool.length === 0 ? (
            <div className="surface-card flex items-center gap-2 p-4 text-xs text-text-secondary">
              <ShieldAlert size={15} className="text-success" aria-hidden="true" />
              صف مشترک خالی است؛ همه تیکت‌های فعال صاحب دارند.
            </div>
          ) : (
            <ul className="space-y-2">
              {pool.map((ticket) => (
                <TicketLine
                  key={ticket.id}
                  ticket={ticket}
                  action={
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void claim(ticket.id)}
                      loading={claiming === ticket.id}
                    >
                      <UserCheck size={13} className="ml-1" aria-hidden="true" />
                      برداشتن
                    </Button>
                  }
                />
              ))}
            </ul>
          )}
        </section>

        {/* Team load */}
        <section className="surface-card p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-text">
            <Users size={16} className="text-success" aria-hidden="true" />
            بار کاری تیم
          </h2>
          {workload.length === 0 ? (
            <p className="text-xs text-text-muted">کارشناس واجد شرایطی ثبت نشده است.</p>
          ) : (
            <ul className="space-y-2">
              {workload.map((agent) => (
                <li key={agent.userId}>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className={`font-bold ${agent.userId === viewerId ? "text-accent" : "text-text"}`}>
                      {agentName(agent)}
                      {agent.userId === viewerId && <span className="mr-1 text-[10px]">(شما)</span>}
                    </span>
                    <span className="num-tabular text-text-muted">
                      {fa(agent.openCount)} تیکت فعال
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-active">
                    <div
                      className={`h-full rounded-full ${agent.userId === viewerId ? "bg-accent" : "bg-success/70"}`}
                      style={{ width: `${Math.round((agent.openCount / maxLoad) * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[10px] leading-relaxed text-text-faint">
            تیکت جدید به کارشناس کم‌بارتر ارجاع می‌شود؛ اگر تیکتی بدون صاحب بماند، مدیر ارشد آن را در
            داشبورد نظارتی می‌بیند.
          </p>
        </section>
      </div>
    </RolePanelShell>
  );
}

// ─── Small presentational pieces ───────────────────────────────────────────

function Snapshot({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone: string;
}) {
  return (
    <div className="surface-card p-3.5">
      <div className={`mb-2 ${tone}`}>{icon}</div>
      <div className="num-tabular text-lg font-bold text-text">{value}</div>
      <div className="mt-0.5 text-[11px] text-text-muted">{label}</div>
    </div>
  );
}

function TicketLine({
  ticket,
  action,
}: {
  ticket: TicketRow;
  action?: React.ReactNode;
}) {
  const sla = SLA_META[ticket.sla] ?? SLA_META.none;
  return (
    <li className="surface-card surface-card-hover flex flex-wrap items-center justify-between gap-3 p-3.5">
      <Link
        href={`${QUEUE}?ticket=${ticket.id}` as never}
        className="min-w-0 flex-1"
        onClick={() => playClickTick()}
      >
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <Badge variant={sla.tone} size="sm">
            {sla.label}
          </Badge>
          <Badge variant={PRIORITY_TONE[ticket.priority] ?? "default"} size="sm">
            {ticket.priorityLabel}
          </Badge>
          <Badge variant="default" size="sm">
            {ticket.statusLabel}
          </Badge>
          {ticket.unread && (
            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">
              پیام جدید
            </span>
          )}
        </div>
        <p className="truncate text-xs font-bold text-text">{ticket.subject}</p>
        <p className="mt-0.5 truncate text-[10px] text-text-muted">
          <span aria-hidden="true">{ticket.categoryIcon}</span> {ticket.categoryLabel}
          {" · "}
          {ticket.requester?.name ?? "کاربر"}
          {" · "}
          {formatRelativeTime(ticket.lastMessageAt ?? ticket.createdAt)}
          {ticket.slaDueAt && ticket.sla !== "met" ? ` · سررسید ${formatJalaliDateTime(ticket.slaDueAt)}` : ""}
        </p>
      </Link>
      <div className="flex shrink-0 items-center gap-2">{action}</div>
    </li>
  );
}
