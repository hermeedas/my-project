"use client";

// ─── CUSTOMER TICKET THREAD ────────────────────────────────────────────────
// The customer's side of one ticket: what the platform recorded, who owns it,
// how long until the first response is due, and the conversation itself.
//
// Internal staff notes never reach this page — the API filters them out for a
// non-staff caller (`GET /api/tickets/[id]`), so nothing here can leak one.
//
// A reply to a resolved ticket re-opens it (the server decides the new
// status); the page simply re-reads the ticket afterwards so the header and
// the composer stay truthful.

import { useCallback, useEffect, useRef, useState, use } from "react";
import Link from "next/link";
import { useCurrentUser } from "@/core/hooks/useCurrentUser";
import { ArrowRight, Send, Headphones, User as UserIcon, MessageSquare, ShieldCheck, Timer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { showToast, ToastContainer } from "@/components/ui/Toast";
import { TicketHistoryTimeline, type TicketHistoryEvent } from "@/components/tickets/TicketHistory";
import { formatJalaliDateTime, formatRelativeTime } from "@/core/utils/jalali";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import {
  slaState,
  ticketCategory,
  ticketPriority,
  ticketStatus,
} from "@/core/tickets/taxonomy";

interface TicketMessage {
  id: string;
  senderId: string;
  senderName: string | null;
  senderRole: string | null;
  isInternal: boolean;
  content: string;
  createdAt: string;
}

interface TicketDetail {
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
  createdAt: string;
  firstResponseAt: string | null;
  slaDueAt: string | null;
  canReply: boolean;
  assignee: { id: string; name: string | null; role: string } | null;
  messages: TicketMessage[];
  /** The ticket record. The API sends only the `public` rows to a customer. */
  history?: TicketHistoryEvent[];
}

const STAFF_ROLES = ["support_agent", "admin", "super_admin", "moderator", "financial_manager"];

export default function TicketDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, isLoading } = useCurrentUser();
  if (isLoading) return <Skeleton className="mx-auto mt-6 h-28 max-w-3xl rounded-3xl" />;
  if (!user) return (
    <div className="mx-auto max-w-3xl space-y-4 p-6 text-text">
      <p>برای مشاهده تیکت وارد حساب شوید.</p>
      <Link href="/login?next=/support" className="text-accent underline">ورود به حساب</Link>
    </div>
  );
  return <TicketThread key={JSON.stringify([user.id, id])} id={id} userId={user.id} />;
}

function TicketThread({ id, userId }: { id: string; userId: string }) {
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch(`/api/tickets/${encodeURIComponent(id)}`, {
        cache: "no-store", signal, headers: { "X-Karixo-Expected-User": userId },
      });
      const data = await res.json();
      if (signal?.aborted) return;
      if (res.status === 404 || res.status === 403) {
        setTicket(null);
        setUnavailable(false);
      } else if (res.ok && data.success && data.data) {
        setTicket(data.data);
        setUnavailable(false);
      } else {
        throw new Error("TICKET_UNAVAILABLE");
      }
    } catch {
      if (!signal?.aborted) {
        setTicket(null);
        setUnavailable(true);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [id, userId]);

  useEffect(() => {
    const controller = new AbortController();
    // The async fetch updates state only with its result; cleanup cancels stale reads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [ticket?.messages.length]);

  const send = async () => {
    const content = reply.trim();
    if (!content || !ticket || sending) return;
    setSending(true);
    playClickTick();

    try {
      const res = await fetch(`/api/tickets/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Karixo-Expected-User": userId },
        body: JSON.stringify({ content }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data?.message || "خطا در ارسال پیام");
        return;
      }
      playSuccessChime();
      setReply("");
      // Re-read: the reply may have re-opened a resolved ticket.
      await load();
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-bg p-6">
        <div className="mx-auto max-w-3xl space-y-3">
          <Skeleton className="h-28 w-full rounded-3xl" />
          <Skeleton className="h-52 w-full rounded-3xl" />
        </div>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg text-text">
        <MessageSquare size={40} className="text-text-muted" aria-hidden="true" />
        <p className="text-sm text-text-muted" role={unavailable ? "alert" : undefined}>
          {unavailable ? "دریافت تیکت ممکن نبود." : "تیکت مورد نظر یافت نشد"}
        </p>
        {unavailable && <Button size="sm" onClick={() => { setLoading(true); void load(); }}>تلاش دوباره</Button>}
        <Link href="/support">
          <Button variant="outline" size="sm">
            بازگشت به پشتیبانی
          </Button>
        </Link>
      </div>
    );
  }

  const status = ticketStatus(ticket.status);
  const category = ticketCategory(ticket.category);
  const priority = ticketPriority(ticket.priority);
  const sla = slaState({ dueAt: ticket.slaDueAt, firstResponseAt: ticket.firstResponseAt });
  const isClosed = ticket.status === "closed";

  return (
    <div className="flex min-h-screen flex-col bg-bg font-sans text-text">
      <ToastContainer />

      <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/support"
            className="flex items-center gap-2 text-xs font-medium text-text-muted transition-colors hover:text-text"
          >
            <ArrowRight size={16} aria-hidden="true" />
            <span>بازگشت به مرکز پشتیبانی</span>
          </Link>
          <div className="flex items-center gap-2 text-sm font-bold text-text">
            <MessageSquare size={16} className="text-accent" aria-hidden="true" />
            <span>پیگیری پرونده تیکت</span>
          </div>
          <div className="w-16" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-8 sm:px-6">
        {/* Ticket header */}
        <div className="surface-card p-5 sm:p-7">
          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
            <Badge variant={status.tone}>{status.customerLabel}</Badge>
            <Badge variant={priority.tone}>{priority.label}</Badge>
            <span className="inline-flex items-center gap-1 text-[11px] text-text-muted">
              <span aria-hidden="true">{category.icon}</span>
              {category.label}
            </span>
            {sla === "met" && (
              <Badge variant="success" size="sm">
                <ShieldCheck size={11} className="ml-1" aria-hidden="true" />
                پاسخ داده شد
              </Badge>
            )}
            {(sla === "on_track" || sla === "due_soon" || sla === "breached") && ticket.slaDueAt && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] ${
                  sla === "breached" ? "text-danger" : "text-text-muted"
                }`}
              >
                <Timer size={11} aria-hidden="true" />
                {sla === "breached" ? "مهلت پاسخ گذشته" : "مهلت پاسخ"}:{" "}
                {formatJalaliDateTime(ticket.slaDueAt)}
              </span>
            )}
          </div>

          <h2 className="mb-2 text-xl font-bold text-text">{ticket.subject}</h2>
          {ticket.description && (
            <p className="text-xs leading-relaxed text-text-secondary sm:text-sm">{ticket.description}</p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-muted">
            <span>ثبت شده در {formatJalaliDateTime(ticket.createdAt)}</span>
            <span className="inline-flex items-center gap-1">
              <Headphones size={12} aria-hidden="true" />
              {ticket.assignee?.name
                ? `کارشناس پیگیر: ${ticket.assignee.name}`
                : "در صف بررسی — به‌زودی به کارشناس ارجاع می‌شود"}
            </span>
          </div>
        </div>

        {/* Conversation */}
        <div className="surface-card space-y-4 p-5 sm:p-6">
          <h3 className="text-sm font-bold text-text">تاریخچه پاسخ‌ها و مکاتبه</h3>

          {ticket.messages.length === 0 && (
            <p className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-text-muted">
              هنوز پیامی ثبت نشده است؛ اولین پاسخ کارشناس به شما اطلاع داده می‌شود.
            </p>
          )}

          {ticket.messages.map((msg) => {
            const isSupport = STAFF_ROLES.includes(msg.senderRole ?? "");
            return (
              <div key={msg.id} className={`flex gap-3 ${isSupport ? "" : "flex-row-reverse"}`}>
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                    isSupport
                      ? "border-info/40 bg-info/15 text-info"
                      : "border-success/40 bg-success/15 text-success"
                  }`}
                >
                  {isSupport ? <Headphones size={16} /> : <UserIcon size={16} />}
                </div>

                <div className={`max-w-[80%] ${isSupport ? "" : "text-left"}`}>
                  <div
                    className={`rounded-2xl px-4 py-3 text-xs leading-relaxed sm:text-[13px] ${
                      isSupport
                        ? "rounded-tr-md border border-border bg-surface-muted text-text-secondary"
                        : "rounded-tl-md bg-accent text-white"
                    }`}
                  >
                    <p className="whitespace-pre-line">{msg.content}</p>
                  </div>
                  <div className="mt-1 flex items-center justify-start gap-2 px-1">
                    <span className="text-[10px] font-bold text-text-muted">
                      {msg.senderName ?? (isSupport ? "پشتیبانی کاریکسو" : "شما")}
                    </span>
                    <span className="text-[10px] text-text-faint">{formatRelativeTime(msg.createdAt)}</span>
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>

        {/* History — the ticket's own record, from creation to resolution. */}
        <section className="surface-card p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-text">سوابق و تغییرات این تیکت</h3>
            <span className="text-[11px] text-text-muted">
              {(ticket.history?.length ?? 0).toLocaleString("fa-IR")} رویداد ثبت‌شده
            </span>
          </div>
          <TicketHistoryTimeline
            events={ticket.history ?? []}
            emptyDescription="به‌محض ثبت اولین تغییر (ارجاع، پاسخ یا تغییر وضعیت) این بخش به‌روزرسانی می‌شود."
          />
        </section>

        {/* Reply */}
        {isClosed ? (
          <div className="surface-card p-5 text-center text-xs text-text-muted">
            این تیکت بسته شده است. برای پیگیری، تیکت تازه‌ای ثبت کنید.
          </div>
        ) : null}

        {ticket.canReply ? (
          <div className="surface-card p-5">
            <div className="flex items-end gap-2">
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                maxLength={5000}
                rows={2}
                placeholder="پاسخ خود را بنویسید..."
                className="flex-1 resize-none rounded-2xl border border-border bg-bg px-4 py-3 text-xs text-text outline-none transition-all focus:border-accent sm:text-sm"
                aria-label="پاسخ خود را بنویسید"
              />
              <Button
                onClick={() => void send()}
                aria-label="ارسال پاسخ"
                loading={sending}
                disabled={!reply.trim()}
                size="lg"
              >
                <Send size={15} aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
