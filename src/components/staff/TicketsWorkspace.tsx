"use client";

// ─── KARIXO TICKET WORKSPACE (SUPPORT DESK + ADMIN) ────────────────────────
// One shared workspace, two deployments:
//
//   <TicketsWorkspace mode="support" />  → /support/desk/tickets
//   <TicketsWorkspace mode="admin" />    → /admin/tickets (supervisor extras)
//
// What it does
//   • queue with real filters (status · priority · category · team · mine /
//     unassigned · search · closed), sorted so open + urgent work is on top
//   • owner column: who holds the ticket, or «در صف» when nobody does
//   • SLA badge per ticket (روی زمان · نزدیک سررسید · نقض‌شده · پاسخ داده شده)
//   • one-click «برداشتن تیکت», reassignment, release, status/priority/category
//     changes — every one validated again on the server
//   • the thread with a clear split between the customer reply and the
//     internal note (never sent to the customer)
//   • supervisor extras: per-agent workload + «توزیع مجدد صف»
//
// The component owns no business rules: it renders what the API returns. All
// the decisions (who may claim, which transition is legal, who is least busy)
// live in `src/services/tickets/*`.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Filter,
  Inbox,
  MessageSquare,
  RefreshCcw,
  Send,
  Scale,
  StickyNote,
  History,
  Timer,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Drawer } from "@/components/ui/Drawer";
import { Textarea } from "@/components/ui/Textarea";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { EmptyState } from "@/components/ui/EmptyState";
import { TicketHistoryTimeline, type TicketHistoryEvent } from "@/components/tickets/TicketHistory";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_TEAMS,
  ticketCategoryOptions,
} from "@/core/tickets/taxonomy";

// ─── Types (mirror of the API contract) ────────────────────────────────────

type Tone = "default" | "success" | "warning" | "danger" | "info" | "accent";
type SlaState = "on_track" | "due_soon" | "breached" | "met" | "none";

interface TicketRow {
  id: string;
  subject: string;
  description: string | null;
  status: string;
  statusLabel: string;
  priority: string;
  priorityLabel: string;
  category: string;
  categoryLabel: string;
  categoryIcon: string;
  team: string;
  relatedRequestId: string | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
  firstResponseAt: string | null;
  slaDueAt: string | null;
  sla: SlaState;
  unread: boolean;
  awaitingMe: boolean;
  requester: { id: string; name: string | null; role: string } | null;
  assignee: { id: string; name: string | null } | null;
}

interface ThreadMessage {
  id: string;
  senderId: string;
  senderName: string | null;
  senderRole: string | null;
  isInternal: boolean;
  content: string;
  createdAt: string;
}

interface TicketDetail extends TicketRow {
  messages: ThreadMessage[];
  /** Full record of the ticket (public + internal rows) — staff only. */
  history: TicketHistoryEvent[];
  transitionOptions: string[];
  assignee: { id: string; name: string | null; role: string } | null;
  requester: { id: string; name: string | null; role: string; phone: string | null } | null;
}

interface TicketStats {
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

interface Filters {
  status: string[];
  priority: string;
  category: string;
  team: string;
  assignment: "me" | "unassigned" | "all";
  q: string;
  includeClosed: boolean;
}

// ─── Labels ────────────────────────────────────────────────────────────────

const STATUS_TONE: Record<string, Tone> = {
  open: "danger",
  in_progress: "info",
  waiting_user: "warning",
  resolved: "success",
  closed: "default",
};

const SLA_META: Record<SlaState, { label: string; tone: Tone; hint: string }> = {
  breached: { label: "نقض SLA", tone: "danger", hint: "زمان پاسخ اولیه گذشته است" },
  due_soon: { label: "نزدیک سررسید", tone: "warning", hint: "کمتر از یک ساعت تا سررسید" },
  on_track: { label: "روی زمان", tone: "info", hint: "در محدوده SLA" },
  met: { label: "پاسخ داده شد", tone: "success", hint: "اولین پاسخ در محدوده SLA ثبت شد" },
  none: { label: "بدون SLA", tone: "default", hint: "" },
};

const PRIORITY_TONE: Record<string, Tone> = {
  urgent: "danger",
  high: "warning",
  normal: "info",
  low: "default",
};

const ROLE_LABEL: Record<string, string> = {
  client: "کارفرما",
  specialist: "متخصص",
  moderator: "ناظر",
  support_agent: "پشتیبان",
  financial_manager: "مدیر مالی",
  admin: "مدیر",
  super_admin: "مدیر ارشد",
};

const CANNED_REPLIES = [
  { id: "ack", label: "دریافت تیکت", text: "سلام و وقت بخیر. تیکت شما دریافت شد و در حال بررسی است." },
  {
    id: "info",
    label: "درخواست اطلاعات",
    text: "برای پیگیری دقیق‌تر، لطفا شناسه سفارش و تاریخ سرویس را ارسال کنید.",
  },
  {
    id: "finance",
    label: "ارجاع به مالی",
    text: "موضوع شما به واحد مالی ارجاع شد؛ نتیجه پس از بررسی طبق سیاست قرارداد اعلام می‌شود.",
  },
  {
    id: "resolve",
    label: "جمع‌بندی و حل",
    text: "مشکل شما بررسی و برطرف شد. اگر همچنان موردی باقی است همین‌جا بنویسید.",
  },
];

function agentName(agent: { firstName?: string | null; lastName?: string | null } | AgentLoad) {
  const full = `${("firstName" in agent ? agent.firstName : "") ?? ""} ${
    ("lastName" in agent ? agent.lastName : "") ?? ""
  }`.trim();
  return full || "کارشناس";
}

// ─── Component ─────────────────────────────────────────────────────────────

export function TicketsWorkspace({ mode }: { mode: "support" | "admin" }) {
  const isAdmin = mode === "admin";

  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [stats, setStats] = useState<TicketStats | null>(null);
  const [workload, setWorkload] = useState<AgentLoad[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [filters, setFilters] = useState<Filters>({
    status: [],
    priority: "",
    category: "",
    team: "",
    assignment: "all",
    q: "",
    includeClosed: false,
  });
  const [searchInput, setSearchInput] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState("");

  const detailRef = useRef<HTMLDivElement | null>(null);
  // Deep link: notifications point at `/support/desk/tickets?ticket=<id>`, and
  // the oversight dashboard links into the same queue. Opening the workspace
  // must land on the ticket that was asked for, not on an empty pane.
  const searchParams = useSearchParams();
  // `useSearchParams()` is null outside an app-router provider (for example in
  // a standalone render/story), so the deep link has to degrade to "no link".
  const deepLinkTicket = searchParams?.get("ticket") ?? null;
  const deepLinkOpened = useRef(false);

  // ── Data loading ─────────────────────────────────────────────────────────

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (filters.status.length > 0) params.set("status", filters.status.join(","));
    if (filters.priority) params.set("priority", filters.priority);
    if (filters.category) params.set("category", filters.category);
    if (filters.team) params.set("team", filters.team);
    params.set("assignment", filters.assignment);
    if (filters.q.trim().length >= 2) params.set("q", filters.q.trim());
    if (filters.includeClosed) params.set("includeClosed", "1");
    params.set("limit", "80");
    return params.toString();
  }, [filters]);

  const load = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (options.silent) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/staff/tickets?${query}`, {
          headers: authHeaders(),
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok) {
          setError(payload?.message || "خطا در دریافت صف تیکت‌ها");
          return;
        }
        setTickets(payload.data?.tickets ?? []);
        setStats(payload.data?.stats ?? null);
        setWorkload(payload.data?.workload ?? []);
      } catch {
        setError("ارتباط با سرور برقرار نشد");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [query]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A queue is a live surface: poll quietly so a new ticket shows up without a
  // manual refresh, and stop the interval as soon as the tab is hidden.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load({ silent: true });
    };
    const id = window.setInterval(tick, 45_000);
    return () => window.clearInterval(id);
  }, [load]);

  const loadDetail = useCallback(async (ticketId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/staff/tickets/${ticketId}`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      const payload = await res.json();
      if (res.ok) {
        setDetail(payload.data);
        setReply("");
        setNote("");
      } else {
        showToast("error", payload?.message || "خطا در دریافت تیکت");
      }
    } catch {
      showToast("error", "ارتباط با سرور برقرار نشد");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openTicket = (ticketId: string) => {
    playClickTick();
    setSelectedId(ticketId);
    setMobileDetailOpen(true);
    void loadDetail(ticketId);
  };

  useEffect(() => {
    if (deepLinkOpened.current || !deepLinkTicket) return;
    deepLinkOpened.current = true;
    setSelectedId(deepLinkTicket);
    void loadDetail(deepLinkTicket);
  }, [deepLinkTicket, loadDetail]);

  // ── Filters ──────────────────────────────────────────────────────────────

  const toggleStatus = (status: string) =>
    setFilters((prev) => ({
      ...prev,
      status: prev.status.includes(status)
        ? prev.status.filter((s) => s !== status)
        : [...prev.status, status],
    }));

  const activeFilterCount =
    filters.status.length +
    (filters.priority ? 1 : 0) +
    (filters.category ? 1 : 0) +
    (filters.team ? 1 : 0) +
    (filters.assignment !== "all" ? 1 : 0) +
    (filters.includeClosed ? 1 : 0);

  const resetFilters = () => {
    playClickTick();
    setSearchInput("");
    setFilters({
      status: [],
      priority: "",
      category: "",
      team: "",
      assignment: "all",
      q: "",
      includeClosed: false,
    });
  };

  // ── Actions ──────────────────────────────────────────────────────────────

  const patchTicket = async (
    payload: Record<string, unknown>,
    options: { successMessage?: string; actionKey: string }
  ) => {
    if (!selectedId) return;
    setBusyAction(options.actionKey);
    playClickTick();
    try {
      const res = await fetch(`/api/staff/tickets/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data?.message || "عملیات انجام نشد");
        return;
      }
      playSuccessChime();
      showToast("success", options.successMessage || data.message || "ذخیره شد");
      // The PATCH already returns the fresh detail; fall back to a refetch.
      if (data.data?.detail) setDetail(data.data.detail);
      else await loadDetail(selectedId);
      void load({ silent: true });
    } catch {
      showToast("error", "ارتباط با سرور برقرار نشد");
    } finally {
      setBusyAction(null);
    }
  };

  const sendMessage = async (internal: boolean) => {
    if (!selectedId) return;
    const content = internal ? note : reply;
    if (content.trim().length < 2) {
      showToast("error", "متن پیام خیلی کوتاه است");
      return;
    }
    setBusyAction(internal ? "note" : "reply");
    playClickTick();
    try {
      const res = await fetch(`/api/staff/tickets/${selectedId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ content, internal }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data?.message || "ارسال پیام ناموفق بود");
        return;
      }
      playSuccessChime();
      showToast("success", data.message || "پیام ثبت شد");
      if (internal) setNote("");
      else setReply("");
      await loadDetail(selectedId);
      void load({ silent: true });
    } catch {
      showToast("error", "ارتباط با سرور برقرار نشد");
    } finally {
      setBusyAction(null);
    }
  };

  const rebalance = async () => {
    setBusyAction("rebalance");
    playClickTick();
    try {
      const res = await fetch("/api/staff/tickets/rebalance", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(filters.team ? { team: filters.team } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data?.message || "توزیع مجدد انجام نشد");
        return;
      }
      playSuccessChime();
      showToast("success", data.message || "صف بازتوزیع شد");
      void load({ silent: true });
    } catch {
      showToast("error", "ارتباط با سرور برقرار نشد");
    } finally {
      setBusyAction(null);
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────

  const selected = detail && detail.id === selectedId ? detail : null;

  return (
    <section className="font-sans space-y-4">
      {/* Header: counters + supervisor actions */}
      <div className="surface-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-text">
              <MessageSquare size={17} className="text-accent" />
              {isAdmin ? "مدیریت تیکت‌ها و صف پشتیبانی" : "صف تیکت‌های من و تیم"}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              {isAdmin
                ? "نمای کامل تیکت‌های همه کاربران، توزیع بار بین کارشناسان و کنترل SLA"
                : "تیکت‌های اختصاص‌یافته به شما، صف مشترک و تیکت‌های بدون صاحب"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load({ silent: true })}
              loading={refreshing}
            >
              <RefreshCcw size={14} className="ml-1" aria-hidden="true" />
              به‌روزرسانی
            </Button>
            {isAdmin && (
              <Button size="sm" onClick={() => void rebalance()} loading={busyAction === "rebalance"}>
                <Users size={14} className="ml-1" aria-hidden="true" />
                توزیع مجدد صف
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <StatChip label="در صف" value={stats?.open ?? 0} tone="danger" icon={<Inbox size={13} />} />
          <StatChip label="در حال بررسی" value={stats?.inProgress ?? 0} tone="info" icon={<Clock size={13} />} />
          <StatChip label="منتظر کاربر" value={stats?.waitingUser ?? 0} tone="warning" icon={<MessageSquare size={13} />} />
          <StatChip label="بدون صاحب" value={stats?.unassigned ?? 0} tone="accent" icon={<Users size={13} />} />
          <StatChip label="نقض SLA" value={stats?.overdue ?? 0} tone="danger" icon={<AlertTriangle size={13} />} />
          <StatChip
            label="میانگین پاسخ"
            value={stats?.avgFirstResponseMinutes ?? 0}
            suffix="دقیقه"
            tone="success"
            icon={<Timer size={13} />}
          />
        </div>
      </div>

      {/* Toolbar */}
      <div className="surface-card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-text-secondary">
            <Filter size={14} aria-hidden="true" />
            فیلترها
          </div>
          {(["open", "in_progress", "waiting_user", "resolved", "closed"] as const).map((status) => {
            const active = filters.status.includes(status);
            const label =
              status === "open"
                ? "در صف"
                : status === "in_progress"
                  ? "در حال بررسی"
                  : status === "waiting_user"
                    ? "منتظر کاربر"
                    : status === "resolved"
                      ? "حل شده"
                      : "بسته";
            return (
              <button
                key={status}
                type="button"
                onClick={() => toggleStatus(status)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition-all ${
                  active
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-muted text-text-muted hover:text-text"
                }`}
              >
                {label}
              </button>
            );
          })}
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="flex items-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs text-text-muted hover:text-text"
            >
              <X size={12} aria-hidden="true" />
              پاک کردن ({activeFilterCount})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <SearchPicker
            label="دسته‌بندی"
            options={ticketCategoryOptions()}
            value={filters.category}
            onChange={(option) => setFilters((prev) => ({ ...prev, category: option?.id ?? "" }))}
            placeholder="همه دسته‌ها"
          />
          <SearchPicker
            label="اولویت"
            options={TICKET_PRIORITIES.map((priority) => ({
              id: priority.id,
              label: priority.label,
              sublabel: `مهلت پاسخ ${priority.slaHours.toLocaleString("fa-IR")} ساعت`,
            }))}
            value={filters.priority}
            onChange={(option) => setFilters((prev) => ({ ...prev, priority: option?.id ?? "" }))}
            placeholder="همه اولویت‌ها"
          />
          <SearchPicker
            label="تیم"
            options={TICKET_TEAMS.map((team) => ({ id: team.id, label: team.label }))}
            value={filters.team}
            onChange={(option) => setFilters((prev) => ({ ...prev, team: option?.id ?? "" }))}
            placeholder="همه تیم‌ها"
          />
          <SearchPicker
            label="تخصیص"
            options={[
              { id: "all", label: "همه تیکت‌ها" },
              { id: "me", label: "فقط تیکت‌های من" },
              { id: "unassigned", label: "بدون صاحب" },
            ]}
            value={filters.assignment}
            clearable={false}
            onChange={(option) =>
              setFilters((prev) => ({
                ...prev,
                assignment: (option?.id as Filters["assignment"]) ?? "all",
              }))
            }
          />
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <form
            className="flex-1 min-w-[200px]"
            onSubmit={(event) => {
              event.preventDefault();
              setFilters((prev) => ({ ...prev, q: searchInput }));
            }}
          >
            <Input
              label="جستجو"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="عنوان یا متن تیکت..."
              className="bg-bg"
            />
          </form>
          <Button
            type="button"
            variant={filters.includeClosed ? "primary" : "outline"}
            size="md"
            onClick={() => setFilters((prev) => ({ ...prev, includeClosed: !prev.includeClosed }))}
          >
            <CheckCircle2 size={14} className="ml-1" aria-hidden="true" />
            نمایش بسته‌شده‌ها
          </Button>
        </div>
      </div>

      {/* Supervisor workload */}
      {isAdmin && workload.length > 0 && (
        <div className="surface-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-text">
              <Scale size={14} className="text-accent" aria-hidden="true" />
              توزیع بار بین کارشناسان
            </h3>
            <span className="text-[11px] text-text-muted">
              {workload.length.toLocaleString("fa-IR")} کارشناس فعال
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {workload
              .slice()
              .sort((a, b) => b.weight - a.weight)
              .map((agent) => {
                const max = Math.max(...workload.map((a) => a.weight), 1);
                return (
                  <div key={agent.userId} className="rounded-xl border border-border bg-surface-muted p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-text">{agentName(agent)}</span>
                      <span className="text-text-muted">
                        {agent.openCount.toLocaleString("fa-IR")} تیکت باز
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-active">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.round((agent.weight / max) * 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {error && (
        <div className="surface-card flex items-center justify-between gap-3 p-4 text-xs text-danger">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            تلاش دوباره
          </Button>
        </div>
      )}

      {/* Queue + detail */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="surface-card max-h-[calc(100vh-260px)] overflow-y-auto p-2">
          {loading ? (
            <div className="space-y-2 p-1">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-24 w-full rounded-2xl" />
              ))}
            </div>
          ) : tickets.length === 0 ? (
            <EmptyState
              icon={<Inbox size={34} />}
              title="تیکتی در این فیلتر نیست"
              description="با تغییر فیلترها یا پاک کردن آن‌ها دوباره تلاش کنید."
            />
          ) : (
            <ul className="space-y-2">
              {tickets.map((ticket) => {
                const sla = SLA_META[ticket.sla];
                return (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => openTicket(ticket.id)}
                      className={`w-full rounded-2xl border p-3.5 text-right transition-all ${
                        selectedId === ticket.id
                          ? "border-accent bg-accent/10"
                          : "border-border bg-surface-muted hover:border-border-light"
                      }`}
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant={STATUS_TONE[ticket.status] ?? "default"} size="sm">
                          {ticket.statusLabel}
                        </Badge>
                        <Badge variant={PRIORITY_TONE[ticket.priority] ?? "default"} size="sm">
                          {ticket.priorityLabel}
                        </Badge>
                        {ticket.sla !== "met" && ticket.sla !== "none" && (
                          <Badge variant={sla.tone} size="sm">
                            {sla.label}
                          </Badge>
                        )}
                        {ticket.unread && (
                          <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">
                            جدید
                          </span>
                        )}
                      </div>
                      <h3 className="line-clamp-1 text-sm font-bold text-text">{ticket.subject}</h3>
                      <p className="mt-1 line-clamp-1 text-[11px] text-text-muted">
                        <span aria-hidden="true">{ticket.categoryIcon}</span> {ticket.categoryLabel}
                        {" · "}
                        {ticket.requester?.name ?? "کاربر"}
                      </p>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-text-muted">
                        <span className="flex items-center gap-1">
                          <UserCheck size={12} aria-hidden="true" />
                          {ticket.assignee?.name ?? "بدون صاحب"}
                        </span>
                        <span>{formatRelativeTime(ticket.lastMessageAt ?? ticket.createdAt)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Desktop detail */}
        <div ref={detailRef} className="hidden min-w-0 lg:block">
          {detailLoading ? (
            <div className="surface-card space-y-3 p-4">
              <Skeleton className="h-8 w-1/2 rounded-xl" />
              <Skeleton className="h-24 w-full rounded-2xl" />
              <Skeleton className="h-24 w-full rounded-2xl" />
            </div>
          ) : selected ? (
            <TicketDetailPane
              ticket={selected}
              isAdmin={isAdmin}
              busyAction={busyAction}
              reply={reply}
              note={note}
              onReplyChange={setReply}
              onNoteChange={setNote}
              onSendReply={() => void sendMessage(false)}
              onSendNote={() => void sendMessage(true)}
              onClaim={() =>
                void patchTicket({ action: "claim" }, { actionKey: "claim", successMessage: "تیکت برداشته شد" })
              }
              onRelease={() =>
                void patchTicket({ action: "release" }, { actionKey: "release", successMessage: "تیکت آزاد شد" })
              }
              onOpenAssign={() => {
                setAssignTarget(selected.assignee?.id ?? "");
                setAssignOpen(true);
              }}
              onStatus={(status) =>
                void patchTicket({ action: "status", status }, { actionKey: `status:${status}` })
              }
              onPriority={(priority) =>
                void patchTicket({ action: "priority", priority }, { actionKey: "priority" })
              }
              onCategory={(category) =>
                void patchTicket({ action: "category", category }, { actionKey: "category" })
              }
              onTeam={(team) =>
                void patchTicket({ action: "team", team }, { actionKey: "team" })
              }
            />
          ) : (
            <div className="surface-card flex h-full min-h-[320px] items-center justify-center p-6">
              <EmptyState
                icon={<MessageSquare size={34} />}
                title="یک تیکت را انتخاب کنید"
                description="برای دیدن مکالمه، تاریخچه و تغییر وضعیت، تیکتی از صف را باز کنید."
              />
            </div>
          )}
        </div>
      </div>

      {/* Mobile detail */}
      <Drawer
        open={mobileDetailOpen && Boolean(selected)}
        onClose={() => setMobileDetailOpen(false)}
        title={selected ? selected.subject : ""}
        side="left"
        size="lg"
      >
        {selected && (
          <TicketDetailPane
            ticket={selected}
            isAdmin={isAdmin}
            busyAction={busyAction}
            reply={reply}
            note={note}
            onReplyChange={setReply}
            onNoteChange={setNote}
            onSendReply={() => void sendMessage(false)}
            onSendNote={() => void sendMessage(true)}
            onClaim={() =>
              void patchTicket({ action: "claim" }, { actionKey: "claim", successMessage: "تیکت برداشته شد" })
            }
            onRelease={() =>
              void patchTicket({ action: "release" }, { actionKey: "release", successMessage: "تیکت آزاد شد" })
            }
            onOpenAssign={() => {
              setAssignTarget(selected.assignee?.id ?? "");
              setAssignOpen(true);
            }}
            onStatus={(status) =>
              void patchTicket({ action: "status", status }, { actionKey: `status:${status}` })
            }
            onPriority={(priority) =>
              void patchTicket({ action: "priority", priority }, { actionKey: "priority" })
            }
            onCategory={(category) =>
              void patchTicket({ action: "category", category }, { actionKey: "category" })
            }
            onTeam={(team) => void patchTicket({ action: "team", team }, { actionKey: "team" })}
          />
        )}
      </Drawer>

      {/* Assignment modal */}
      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="تخصیص تیکت به کارشناس" size="md">
        <div className="space-y-4">
          <SearchPicker
            label="کارشناس"
            options={workload.map((agent) => ({
              id: agent.userId,
              label: agentName(agent),
              sublabel: `${agent.openCount.toLocaleString("fa-IR")} تیکت باز · ${
                ROLE_LABEL[agent.role] ?? agent.role
              }`,
            }))}
            value={assignTarget}
            onChange={(option) => setAssignTarget(option?.id ?? "")}
            placeholder="انتخاب کارشناس..."
            required
            emptyMessage="کارشناس فعالی برای تخصیص وجود ندارد"
          />
          <p className="text-[11px] text-text-muted">
            کارشناسی که کمترین بار کاری را دارد در بالای فهرست پیشنهاد می‌شود.
          </p>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              loading={busyAction === "assign"}
              onClick={async () => {
                if (!assignTarget) {
                  showToast("error", "کارشناس را انتخاب کنید");
                  return;
                }
                await patchTicket(
                  { action: "assign", agentId: assignTarget },
                  { actionKey: "assign", successMessage: "تیکت تخصیص یافت" }
                );
                setAssignOpen(false);
              }}
            >
              ثبت تخصیص
            </Button>
            <Button variant="outline" onClick={() => setAssignOpen(false)}>
              انصراف
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────

function StatChip({
  label,
  value,
  tone,
  icon,
  suffix,
}: {
  label: string;
  value: number;
  tone: Tone;
  icon: React.ReactNode;
  suffix?: string;
}) {
  const toneClass: Record<Tone, string> = {
    default: "text-text-muted",
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
    info: "text-info",
    accent: "text-accent",
  };
  return (
    <div className="rounded-xl border border-border bg-surface-muted px-3 py-2">
      <div className={`flex items-center gap-1 text-[11px] ${toneClass[tone]}`}>
        {icon}
        {label}
      </div>
      <div className="mt-0.5 text-sm font-bold text-text">
        {value.toLocaleString("fa-IR")}
        {suffix ? <span className="mr-1 text-[10px] text-text-muted">{suffix}</span> : null}
      </div>
    </div>
  );
}

function TicketDetailPane({
  ticket,
  isAdmin,
  busyAction,
  reply,
  note,
  onReplyChange,
  onNoteChange,
  onSendReply,
  onSendNote,
  onClaim,
  onRelease,
  onOpenAssign,
  onStatus,
  onPriority,
  onCategory,
  onTeam,
}: {
  ticket: TicketDetail;
  isAdmin: boolean;
  busyAction: string | null;
  reply: string;
  note: string;
  onReplyChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onSendReply: () => void;
  onSendNote: () => void;
  onClaim: () => void;
  onRelease: () => void;
  onOpenAssign: () => void;
  onStatus: (status: string) => void;
  onPriority: (priority: string) => void;
  onCategory: (category: string) => void;
  onTeam: (team: string) => void;
}) {
  const sla = SLA_META[ticket.sla];

  return (
    <div className="surface-card space-y-4 p-4">
      {/* Head */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-text">{ticket.subject}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
            <Badge variant={STATUS_TONE[ticket.status] ?? "default"} size="sm">
              {ticket.statusLabel}
            </Badge>
            <Badge variant={PRIORITY_TONE[ticket.priority] ?? "default"} size="sm">
              {ticket.priorityLabel}
            </Badge>
            <Badge variant={sla.tone} size="sm">
              {sla.label}
            </Badge>
            <span>
              <span aria-hidden="true">{ticket.categoryIcon}</span> {ticket.categoryLabel}
            </span>
            <span>·</span>
            <span>ایجاد {formatJalaliDateTime(ticket.createdAt)}</span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" onClick={onClaim} loading={busyAction === "claim"}>
            <UserCheck size={13} className="ml-1" aria-hidden="true" />
            برداشتن تیکت
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenAssign}>
            <ArrowLeftRight size={13} className="ml-1" aria-hidden="true" />
            تخصیص
          </Button>
          {ticket.assignee && (
            <Button size="sm" variant="ghost" onClick={onRelease} loading={busyAction === "release"}>
              آزادسازی
            </Button>
          )}
        </div>
      </div>

      {/* Meta */}
      <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
        <MetaBox label="درخواست‌کننده" value={`${ticket.requester?.name ?? "کاربر"} · ${ROLE_LABEL[ticket.requester?.role ?? "client"] ?? ""}`} />
        <MetaBox label="کارشناس" value={ticket.assignee?.name ?? "بدون صاحب"} />
        <MetaBox label="سررسید پاسخ" value={ticket.slaDueAt ? formatJalaliDateTime(ticket.slaDueAt) : "—"} />
        <MetaBox
          label="شناسه سفارش"
          value={ticket.relatedRequestId ? ticket.relatedRequestId.slice(0, 12) : "—"}
          ltr
        />
      </div>

      {/* Queue controls */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <SearchPicker
          label="تغییر وضعیت"
          options={ticket.transitionOptions.map((status) => ({
            id: status,
            label:
              status === "open"
                ? "در صف"
                : status === "in_progress"
                  ? "در حال بررسی"
                  : status === "waiting_user"
                    ? "منتظر کاربر"
                    : status === "resolved"
                      ? "حل شده"
                      : "بسته شده",
          }))}
          value={ticket.status}
          clearable={false}
          onChange={(option) => option && option.id !== ticket.status && onStatus(option.id)}
          placeholder="انتخاب وضعیت"
        />
        <div className="grid grid-cols-2 gap-2">
          <SearchPicker
            label="اولویت"
            options={TICKET_PRIORITIES.map((priority) => ({ id: priority.id, label: priority.label }))}
            value={ticket.priority}
            clearable={false}
            onChange={(option) => option && option.id !== ticket.priority && onPriority(option.id)}
          />
          <SearchPicker
            label="دسته"
            options={TICKET_CATEGORIES.map((category) => ({ id: category.id, label: category.label }))}
            value={ticket.category}
            clearable={false}
            onChange={(option) => option && option.id !== ticket.category && onCategory(option.id)}
          />
        </div>
      </div>

      {isAdmin && (
        <SearchPicker
          label="تیم مالک"
          options={TICKET_TEAMS.map((team) => ({ id: team.id, label: team.label }))}
          value={ticket.team}
          clearable={false}
          onChange={(option) => option && option.id !== ticket.team && onTeam(option.id)}
        />
      )}

      {/* History ledger — the ticket's own record, internal rows included. */}
      <section className="rounded-2xl border border-border bg-surface-muted/40 p-3">
        <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-text-secondary">
          <History size={13} aria-hidden="true" />
          سوابق و تغییرات تیکت
          <span className="text-[10px] font-normal text-text-muted">
            ({(ticket.history?.length ?? 0).toLocaleString("fa-IR")} رویداد)
          </span>
        </h4>
        <div className="max-h-[240px] overflow-y-auto pr-1">
          <TicketHistoryTimeline events={ticket.history ?? []} showInternal />
        </div>
      </section>

      {/* Thread */}
      <div>
        <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-text-secondary">
          <MessageSquare size={13} aria-hidden="true" />
          مکالمه ({ticket.messages.filter((m) => !m.isInternal).length.toLocaleString("fa-IR")} پیام)
        </h4>
        <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
          {ticket.messages.length === 0 && (
            <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-text-muted">
              هنوز پیامی ثبت نشده است.
            </p>
          )}
          {ticket.messages.map((message) => {
            const staffSide = message.senderRole
              ? ["support_agent", "admin", "super_admin", "moderator", "financial_manager"].includes(
                  message.senderRole
                )
              : false;
            return (
              <div
                key={message.id}
                className={`rounded-2xl border p-3 text-xs ${
                  message.isInternal
                    ? "border-amber-500/40 bg-amber-500/10"
                    : staffSide
                      ? "border-info/40 bg-info/10"
                      : "border-border bg-surface-muted"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-bold text-text">
                    {message.isInternal ? (
                      <>
                        <StickyNote size={12} className="text-amber-400" aria-hidden="true" />
                        یادداشت داخلی · {message.senderName ?? "کارشناس"}
                      </>
                    ) : (
                      <>
                        {message.senderName ?? "کاربر"}
                        <span className="text-[10px] font-normal text-text-muted">
                          {ROLE_LABEL[message.senderRole ?? ""] ?? (staffSide ? "پشتیبانی" : "کاربر")}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="text-[10px] text-text-muted">{formatRelativeTime(message.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-text-secondary">{message.content}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Canned replies */}
      <div className="flex flex-wrap gap-1.5">
        {CANNED_REPLIES.map((canned) => (
          <button
            key={canned.id}
            type="button"
            onClick={() => {
              playClickTick();
              onReplyChange(canned.text);
            }}
            className="rounded-xl border border-border bg-surface-muted px-2.5 py-1 text-[11px] text-text-secondary transition-colors hover:border-accent hover:text-text"
          >
            {canned.label}
          </button>
        ))}
      </div>

      {/* Reply */}
      <div className="space-y-2">
        <Textarea
          label="پاسخ به کاربر (برای کاربر ارسال می‌شود)"
          value={reply}
          onChange={(event) => onReplyChange(event.target.value)}
          rows={3}
          placeholder="پاسخ خود را بنویسید..."
          className="bg-bg"
        />
        <Button className="w-full" onClick={onSendReply} loading={busyAction === "reply"}>
          <Send size={14} className="ml-1" aria-hidden="true" />
          ارسال پاسخ به کاربر
        </Button>
      </div>

      {/* Internal note */}
      <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3">
        <Textarea
          label="یادداشت داخلی (فقط برای کارشناسان)"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          rows={2}
          placeholder="نکته‌ای برای همکاران یا نتیجه بررسی..."
          className="bg-bg"
        />
        <Button
          variant="outline"
          className="w-full"
          onClick={onSendNote}
          loading={busyAction === "note"}
        >
          <StickyNote size={14} className="ml-1" aria-hidden="true" />
          ثبت یادداشت داخلی
        </Button>
      </div>
    </div>
  );
}

function MetaBox({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-surface-muted px-2.5 py-2">
      <div className="text-[10px] text-text-muted">{label}</div>
      <div className="mt-0.5 truncate text-[11px] font-bold text-text" dir={ltr ? "ltr" : undefined}>
        {value}
      </div>
    </div>
  );
}
