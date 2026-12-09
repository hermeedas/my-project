"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useChatPresence } from "@/core/hooks/useChatPresence";
import { apiMutate } from "@/core/hooks/queries/apiQuery";
import { useChatDeliveryReceipts, useChatReadReceipts } from "@/core/hooks/useChatReadReceipts";
import {
  ArrowRight,
  Send,
  Paperclip,
  Search,
  MessageSquare,
  Phone,
  MoreVertical,
  Check,
  CheckCheck,
  Flag,
  Ban,
  Unlock,
  FileText,
  Copy,
  ShieldCheck,
  CreditCard,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { KarixoBrandLink } from "@/components/ui/KarixoLogo";
import { Modal } from "@/components/ui/Modal";
import { showToast } from "@/components/ui/Toast";
import { authHeaders } from "@/components/auth/session";
import { processImage } from "@/core/utils/image";
import { validateUploadFile } from "@/services/storage/file-limits";
import { useCurrentUser, type CurrentUser } from "@/core/hooks/useCurrentUser";
import { wsService } from "@/core/services/wsService";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/core/hooks/queries/keys";
import {
  useChatInbox,
  useChatTarget,
  useMessagesQuery,
  useSendMessageMutation,
  type Conversation,
  type SendMessageInput,
} from "@/core/hooks/queries/chat";
import { formatJalaliDate, formatJalaliTime } from "@/core/utils/jalali";
import { playClickTick, playEscrowTick } from "@/core/sound/soundEngine";

// Stable empty references so `data ?? []` never allocates a new array per
// render (keeps the scroll effect deps referentially stable).
const EMPTY_CONVERSATIONS: Conversation[] = [];

export default function ChatWorkspace() {
  return <Suspense fallback={null}><ChatSession /></Suspense>;
}

function ChatSession() {
  const session = useCurrentUser();
  const params = useSearchParams();
  const target = { conversation: params.get("conversation"), request: params.get("request"), booking: params.get("booking"), profile: params.get("with") };
  if (!session.user) return null;
  // Clear drafts, temporary attachments and conversation state on account change.
  return <ChatForUser key={JSON.stringify([session.user.id, target])} user={session.user} target={target} />;
}

function ChatForUser({ user, target }: { user: CurrentUser; target: { conversation: string | null; request: string | null; booking: string | null; profile: string | null } }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  // true while the user is browsing the conversation list (mobile back button);
  // suppresses deep-link selection until the route changes.
  const [listPaused, setListPaused] = useState(false);
  const [newMessage, setNewMessage] = useState("");
  const [search, setSearch] = useState("");
  const [inboxSearch, setInboxSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [presenceRevision, setPresenceRevision] = useState(0);
  const [personalBusy, setPersonalBusy] = useState(false);
  const router = useRouter();
  const [inChatSearch, setInChatSearch] = useState("");
  const [uploading, setUploading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reporting, setReporting] = useState(false);
  const [querySearch, setQuerySearch] = useState("");
  const [failedSend, setFailedSend] = useState<SendMessageInput | null>(null);
  const [reportedTicketId, setReportedTicketId] = useState<string | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageViewport = useRef<HTMLDivElement>(null);
  const scrollToLatest = useRef(true);
  const userId = user.id;
  // Realtime handler needs the latest active conversation without re-subscribing.
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // P6: conversations + messages are TanStack server state. The send mutation
  // appends optimistically and invalidates on success; P1 realtime invalidates
  // the same keys when a new row is pushed (REST remains the source of truth).
  const queryClient = useQueryClient();
  const conversationsQuery = useChatInbox(userId, inboxSearch, archived);
  const selector: [string, string] | null = target.conversation ? ["conversation", target.conversation] : target.request ? ["request", target.request]
    : target.booking ? ["booking", target.booking] : target.profile ? ["with", target.profile] : null;
  const targetQuery = useChatTarget(userId, selector);
  const detailQuery = useChatTarget(userId, activeId && activeId !== targetQuery.data?.id ? ["conversation", activeId] : null);
  const messagesQuery = useMessagesQuery(activeId, userId, querySearch);
  const sendMutation = useSendMessageMutation(userId);

  const accessDenied = (error: unknown) => [401, 403, 404, 409].includes((error as { status?: number } | null)?.status ?? 0);
  const conversations = accessDenied(conversationsQuery.error) ? EMPTY_CONVERSATIONS : conversationsQuery.data ? [...new Map(conversationsQuery.data.pages.flatMap((page) => page.data).map((conv) => [conv.id, conv])).values()] : EMPTY_CONVERSATIONS;
  const messages = accessDenied(messagesQuery.error) ? [] : messagesQuery.data?.pages.slice().reverse().flatMap((page) => page.data) ?? [];
  const direct = accessDenied(targetQuery.error) ? undefined : targetQuery.data;
  const selected = activeId === direct?.id ? direct : accessDenied(detailQuery.error) ? undefined : detailQuery.data;
  const activeDenied = accessDenied(detailQuery.error) || (activeId === targetQuery.data?.id && accessDenied(targetQuery.error));
  const activeConv = activeId && !activeDenied ? selected ?? conversations.find((c) => c.id === activeId) : undefined;
  const hasTarget = Boolean(selector);
  const archiveEnabled = conversationsQuery.data?.pages[0]?.personalPrivacy === true;
  const personalEnabled = conversationsQuery.data?.pages[0]?.personalState === true;
  const presence = useChatPresence(activeId, userId, personalEnabled && Boolean(activeConv?.canSend), presenceRevision);
  const personalAction = async (action: string, args: Record<string, unknown> = {}) => {
    if (!activeId || personalBusy) return;
    setPersonalBusy(true);
    try {
      await apiMutate(`/api/chat/conversations/${encodeURIComponent(activeId)}/personal`, {
        headers: { "X-Karixo-Expected-User": userId }, body: { action, ...args },
      });
      if (action === "share-presence") setPresenceRevision((revision) => revision + 1);
      if (action === "archive") { setArchived(true); }
      if (action === "restore") { setArchived(false); }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations.messages(activeId, userId) }),
      ]);
      showToast("success", "تنظیم گفتگو ذخیره شد");
    } catch (error) { showToast("error", error instanceof Error ? error.message : "خطا در ذخیره تنظیم گفتگو"); }
    finally { setPersonalBusy(false); }
  };
  useChatDeliveryReceipts(userId, activeId, personalEnabled && Boolean(activeConv) && !inChatSearch.trim() && !querySearch && !messagesQuery.isError, messagesQuery.data);
  useChatReadReceipts(userId, activeId, messageViewport, Boolean(activeConv) && !inChatSearch.trim() && !querySearch && !messagesQuery.isError, messagesQuery.data);
  useEffect(() => {
    const timeout = setTimeout(() => setQuerySearch(inChatSearch.trim()), 250);
    return () => clearTimeout(timeout);
  }, [inChatSearch]);
  useEffect(() => {
    const timeout = setTimeout(() => setInboxSearch(search.trim()), 250);
    return () => clearTimeout(timeout);
  }, [search]);
  const loading = conversationsQuery.isPending;
  const sending = sendMutation.isPending;

  // Activate only an authorized deep link. The inbox itself starts unselected.
  if (activeId === null && !listPaused && direct) {
    setActiveId(direct.id);
  }

  // P1 realtime: receive new messages pushed by Supabase Postgres Changes.
  // REST remains the source of truth — realtime only triggers refetches, and
  // if it is unavailable (or disabled) the app behaves exactly as before.
  useEffect(() => {
    const unsub = wsService.on("message:new", (data: unknown) => {
      const evt = data as { conversationId?: string };
      if (!evt.conversationId) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) });
      if (evt.conversationId === activeIdRef.current) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.conversations.messages(evt.conversationId, userId),
        });
      }
    }, userId);
    const refreshReceipt = (data: unknown) => {
      const evt = data as { conversationId: string };
      if (evt.conversationId === activeIdRef.current) void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.messages(evt.conversationId, userId) });
    };
    const unsubRead = wsService.on("message:read", refreshReceipt, userId);
    const unsubDelivered = wsService.on("message:delivered", refreshReceipt, userId);
    const catchUp = wsService.on("transport:subscribed", () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) });
      if (activeIdRef.current) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.messages(activeIdRef.current, userId) });
      }
    }, userId);
    const disconnect = wsService.connect(userId);
    return () => { unsub(); unsubRead(); unsubDelivered(); catchUp(); disconnect(); };
  }, [userId, queryClient]);

  const latestMessage = messages.at(-1)?.id;
  useEffect(() => {
    if (!querySearch && scrollToLatest.current) messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [latestMessage, activeId, querySearch]);

  const submit = (input: SendMessageInput) => {
    if (sendMutation.isPending || input.conversationId !== activeId || !activeConv?.canSend) return;
    playClickTick();
    setFailedSend(null);
    sendMutation.mutate(input, {
      onSuccess: (data) => { if (data.warning) showToast("warning", data.warning); },
      onError: (err) => {
        setFailedSend(input);
        showToast("error", err.message || "خطا در ارسال پیام");
      },
    });
  };
  const sendContent = (content: string, attachment?: { id: string; type: string }) => {
    if ((!content.trim() && !attachment) || !activeId || sending || !activeConv?.canSend) return;
    if (!attachment) setNewMessage("");
    submit({ conversationId: activeId, clientMessageId: crypto.randomUUID(), content, attachment });
  };
  const handleSend = () => sendContent(newMessage);

  const handleAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeConv?.canSend || sending || uploading) return;
    const validationError = validateUploadFile(file);
    if (validationError) {
      showToast("error", validationError);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setUploading(true);
    try {
      const upload = file.type.startsWith("image/")
        ? new File([(await processImage(file, { maxDimension: 1280, quality: 0.82 })).blob], file.name)
        : file;
      const form = new FormData();
      form.append("file", upload);
      form.append("folder", "chat");
      const res = await fetch("/api/files/upload", { method: "POST", headers: { ...authHeaders(), "X-Karixo-Expected-User": userId }, body: form });
      const data = await res.json();
      if (res.ok && data.success && typeof data.data?.id === "string" && typeof data.data.contentType === "string" && data.data.private === true) {
        if (activeIdRef.current !== activeId) return;
        const contentType = data.data.contentType as string;
        const isImage = contentType.startsWith("image/");
        void sendContent(isImage ? "تصویر" : `فایل: ${file.name}`, {
          id: data.data.id,
          type: contentType,
        });
      } else if (data.error === "CHAT_UPLOAD_QUOTA_EXCEEDED") {
        showToast("error", "سهمیهٔ پیوست‌های گفتگو پر شده است");
      } else if (data.error === "UPLOAD_OUTCOME_UNCONFIRMED") {
        showToast("error", "نتیجهٔ بارگذاری تأیید نشد و پیوست ارسال نشد");
      } else {
        showToast("error", "خطا در بارگذاری فایل");
      }
    } catch {
      showToast("error", "فایل نامعتبر است");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleReport = async () => {
    if (!activeId || reportReason.trim().length < 5) {
      showToast("error", "لطفا شرح مشکل را بنویسید");
      return;
    }
    setReporting(true);
    try {
      const conv = conversations.find((c) => c.id === activeId);
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(), "X-Karixo-Expected-User": userId },
        body: JSON.stringify({
          subject: `گزارش مشکل در گفتگو با ${conv?.participantName ?? ""}`,
          description: reportReason.trim(),
          category: "other",
          relatedRequestId: conv?.relatedRequestId || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        if (typeof data.data?.id === "string") setReportedTicketId(data.data.id);
        showToast("success", "گزارش شما ثبت شد. تیم پشتیبانی بررسی می‌کند.");
        setReportOpen(false);
        setReportReason("");
      } else {
        showToast("error", data.message || "خطا در ثبت گزارش");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setReporting(false);
    }
  };

  const handleBlock = async () => {
    if (!activeId) return;
    setBlocking(true);
    try {
      const conv = conversations.find((c) => c.id === activeId);
      const res = await fetch(conv?.blockedByMe ? "/api/chat/unblock" : "/api/chat/block", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(), "X-Karixo-Expected-User": userId },
        body: JSON.stringify({ conversationId: activeId }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("success", data.message || "انجام شد");
        setMenuOpen(false);
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.forUser(userId) });
      } else {
        showToast("error", data.message || "خطا");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setBlocking(false);
    }
  };

  const copyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      showToast("success", "شماره تلفن کپی شد");
    } catch {
      showToast("info", phone);
    }
  };

  const filteredConvs = conversations;

  const formatTime = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    if (diff < 60000) return "همین الان";
    if (diff < 3600000) return `${Math.floor(diff / 60000).toLocaleString("fa-IR")} دقیقه پیش`;
    if (diff < 86400000) return formatJalaliTime(date);
    return formatJalaliDate(date);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-text">
      <header className="shrink-0 border-b border-border bg-bg/85 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <KarixoBrandLink size={28} />
            <span className="text-border-light">|</span>
            <Link
              href={user.role === "specialist" ? "/specialist/dashboard" : "/client/dashboard"}
              className="flex items-center gap-2 text-xs font-medium text-text-muted transition-colors hover:text-text"
            >
              <ArrowRight size={16} />
              <span>بازگشت به میز کار</span>
            </Link>
            <span className="text-border-light">|</span>
            <div className="flex items-center gap-2 text-sm font-bold text-text">
              <MessageSquare size={16} className="text-accent" />
              <span className="hidden sm:inline">پیام‌رسان امن کاریکسو</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link href={reportedTicketId ? `/support/${encodeURIComponent(reportedTicketId)}` : "/support"} className="text-xs font-medium text-accent">{reportedTicketId ? "پیگیری گزارش" : "پشتیبانی"}</Link>
            <span className="flex items-center gap-1 text-xs text-success">
              <ShieldCheck size={14} />
              <span className="hidden sm:inline">گفتگوی اعضای سفارش</span>
            </span>
          </div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Conversation list */}
        <aside className={`${activeId ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-l border-border bg-surface-muted md:w-80`}>
          <div className="border-b border-border p-4">
            <div className="relative">
              <Search size={15} className="absolute top-1/2 right-3 -translate-y-1/2 text-text-faint" />
              <input
                value={search}
                maxLength={100}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی مکالمات..."
                className="w-full rounded-xl border border-border bg-surface py-2 pr-9 pl-3 text-xs text-text outline-none placeholder:text-text-faint focus:border-accent"
              aria-label="جستجوی مکالمات" />
            </div>
          </div>

          {archiveEnabled && <div className="flex gap-2 px-4 py-2 text-xs">
            <Button size="sm" variant="outline" aria-pressed={!archived} onClick={() => setArchived(false)}>صندوق گفتگو</Button>
            <Button size="sm" variant="outline" aria-pressed={archived} onClick={() => setArchived(true)}>آرشیو شخصی</Button>
          </div>}
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-xs text-text-muted">در حال بارگذاری گفتگوها...</div>
            ) : conversationsQuery.isError ? (
              <button className="p-6 text-sm text-accent" onClick={() => void conversationsQuery.refetch()}>خطا در دریافت گفتگوها؛ تلاش مجدد</button>
            ) : filteredConvs.length === 0 ? (
              <div className="p-8 text-center text-xs text-text-muted">مکالمه‌ای یافت نشد</div>
            ) : (
              filteredConvs.map((conv) => (
                <button
                  key={conv.id}
                  onClick={() => {
                    playClickTick();
                    setListPaused(false);
                    scrollToLatest.current = true;
                    setNewMessage("");
                    setInChatSearch("");
                    setQuerySearch("");
                    router.replace(`/chat?conversation=${encodeURIComponent(conv.id)}`, { scroll: false });
                    setActiveId(conv.id);
                  }}
                  className={`flex w-full cursor-pointer items-start gap-3 border-b border-border p-4 text-right transition-all
                    ${activeId === conv.id ? "border-r-2 border-r-accent bg-surface" : "hover:bg-surface/60"}`}
                >
                  <div className="relative shrink-0">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/30 bg-accent/15 text-sm font-bold text-accent">
                      {conv.participantName[0]}
                    </div>
                    {conv.unreadCount > 0 && (
                      <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center animate-pulse">
                        {conv.unreadCount.toLocaleString("fa-IR")}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="truncate text-xs font-bold text-text">{conv.participantName}</span>
                      <span className="mr-1 shrink-0 text-[10px] text-text-faint">
                        {formatTime(conv.lastMessageAt || new Date().toISOString())}
                      </span>
                    </div>
                    <p className="truncate text-xs text-text-muted">{conv.lastMessagePreview || "—"}</p>
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      {conv.relatedRequestTitle && (
                        <span className="max-w-[140px] truncate rounded-md bg-accent/10 px-2 py-0.5 text-[10px] text-accent">
                          {conv.relatedRequestTitle}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))
            )}
            {conversationsQuery.hasNextPage && <Button className="m-3" size="sm" variant="outline" loading={conversationsQuery.isFetchingNextPage}
              onClick={() => void conversationsQuery.fetchNextPage({ cancelRefetch: false })}>گفتگوهای بیشتر</Button>}
          </div>
        </aside>

        {/* Chat area */}
        <main className={`${activeId ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col bg-bg`}>
          {!activeConv ? (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-text-muted">
              {hasTarget && targetQuery.isError && !direct ? "گفتگوی مقصد در دسترس نیست. گفتگو فقط پس از انتخاب متخصص برای سفارش فعال می‌شود." : "یک گفتگو را از فهرست انتخاب کنید"}
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="flex items-center justify-between border-b border-border bg-surface-muted px-5 py-3">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => {
                      setListPaused(true);
                      setNewMessage("");
                      setInChatSearch("");
                      setQuerySearch("");
                      setActiveId(null);
                    }}
                    className="md:hidden p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400"
                    aria-label="بازگشت"
                  >
                    <ArrowRight size={18} />
                  </button>
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/30 bg-accent/15 text-sm font-bold text-accent">
                    {activeConv.participantName[0]}
                  </div>
                  <div>
                    <div className="text-sm font-bold text-text">{activeConv.participantName}</div>
                    <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
                      <span>{activeConv.participantRole === "specialist" ? "متخصص" : "کارفرما"}</span>
                      {activeConv.closed && <span>• بسته</span>}
                      {activeConv.archived && <span>• آرشیوشده برای شما</span>}
                      {presence.info.typing ? <span role="status">• در حال تایپ</span> : presence.info.online ? <span>• آنلاین در این گفتگو</span> : presence.info.lastSeenAt ? <span>• آخرین فعالیت: {formatTime(presence.info.lastSeenAt)}</span> : null}
                      {messagesQuery.fetchStatus === "paused" && <span role="status">• اتصال قطع است</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {activeConv.relatedRequestId && (
                    <Link
                      href={`/requests/${activeConv.relatedRequestId}`}
                      className="hidden items-center gap-1 rounded-xl border border-accent/20 bg-accent/10 px-3 py-1.5 text-xs text-accent hover:text-accent-hover sm:inline-flex"
                    >
                      <CreditCard size={13} />
                      <span>مشاهده جزئیات سفارش</span>
                    </Link>
                  )}

                  <button
                    className="cursor-pointer rounded-xl p-2 text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
                    aria-label="تماس"
                    onClick={() => setCallOpen(true)}
                  >
                    <Phone size={17} aria-hidden="true" />
                  </button>
                  <div className="relative">
                    <button
                      className="cursor-pointer rounded-xl p-2 text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
                      aria-label="گزینه‌ها"
                      onClick={() => setMenuOpen((v) => !v)}
                    >
                      <MoreVertical size={17} aria-hidden="true" />
                    </button>
                    {menuOpen && (
                      <>
                        <button
                          type="button"
                          aria-label="بستن منو"
                          tabIndex={-1}
                          className="fixed inset-0 z-10 cursor-default"
                          onClick={() => setMenuOpen(false)}
                        />
                        <div className="absolute top-full left-0 z-20 mt-1 w-56 overflow-hidden rounded-2xl border border-border bg-surface shadow-elevated">
                          <button
                            onClick={() => {
                              setMenuOpen(false);
                              setReportOpen(true);
                            }}
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-xs text-text-secondary transition-colors hover:bg-surface-hover"
                          >
                            <Flag size={14} />
                            گزارش تخلف به پشتیبانی
                          </button>
                          {personalEnabled && <div className="space-y-1 border-b border-border p-2">
                            <Button size="sm" variant="outline" disabled={personalBusy} onClick={() => void personalAction(activeConv.archived ? "restore" : "archive")}>{activeConv.archived ? "بازیابی از آرشیو" : "آرشیو برای من"}</Button>
                            <Button size="sm" variant="outline" disabled={personalBusy} onClick={() => {
                              if (window.confirm("پیام‌های فعلی فقط از نمای شما پنهان می‌شوند. ادامه می‌دهید؟")) void personalAction("hide-history");
                            }}>پنهان‌کردن تاریخچه برای من</Button>
                            {!activeConv.closed && !activeConv.isBlocked && <Button size="sm" variant="outline" disabled={personalBusy} aria-pressed={presence.info.sharing}
                              onClick={() => void personalAction("share-presence", { enabled: !presence.info.sharing })}>
                              {presence.info.sharing ? "توقف اشتراک حضور من" : "اشتراک حضور در این گفتگو"}
                            </Button>}
                          </div>}
                          <button
                            onClick={() => {
                              setMenuOpen(false);
                              void handleBlock();
                            }}
                            disabled={blocking || (activeConv.isBlocked && !activeConv.blockedByMe)}
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-xs text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                          >
                            {activeConv.blockedByMe ? <Unlock size={14} /> : <Ban size={14} />}
                            {activeConv.blockedByMe ? "رفع مسدودیت من" : activeConv.isBlocked ? "گفتگو مسدود است" : "مسدودسازی این کاربر"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Messages area */}
              <div className="border-b border-border px-4 py-2">
                <input aria-label="جستجو در پیام‌ها" placeholder="جستجو در پیام‌ها…" maxLength={100} value={inChatSearch}
                  onChange={(event) => setInChatSearch(event.target.value)} className="w-full rounded-xl border border-border bg-surface p-2 text-xs text-text" />
              </div>
              <div ref={messageViewport} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3" onScroll={(event) => {
                const el = event.currentTarget;
                scrollToLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
              }}>
                {messagesQuery.isError && <button className="text-sm text-accent" onClick={() => void messagesQuery.refetch()}>خطا در دریافت پیام‌ها؛ تلاش مجدد</button>}
                {messagesQuery.hasNextPage && <Button variant="outline" size="sm" loading={messagesQuery.isFetchingNextPage} onClick={() => void messagesQuery.fetchNextPage({ cancelRefetch: false })}>پیام‌های قدیمی‌تر</Button>}
                {messagesQuery.isPending ? <p className="text-xs text-text-muted">در حال دریافت پیام‌ها…</p>
                  : !messagesQuery.isError && messages.length === 0 ? <p className="text-xs text-text-muted">{querySearch ? "پیامی مطابق جستجو پیدا نشد" : "هنوز پیامی وجود ندارد"}</p> : null}
                {messages.map((msg) => {
                  const isMine = msg.senderId === userId;
                  const isImage = msg.attachmentType?.startsWith("image/");
                  return (
                    <div key={msg.id} data-unread-message={!isMine && !msg.isRead ? msg.id : undefined} className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm sm:max-w-[70%] ${
                          isMine
                            ? "rounded-tl-sm bg-accent text-white shadow-md shadow-accent/20"
                            : "rounded-tr-sm border border-border bg-surface text-text-secondary"
                        }`}
                      >
                        {msg.attachmentUrl && isImage && (
                          <button
                            type="button"
                            aria-label="باز کردن پیوست در پنجره جدید"
                            className="block mb-2"
                            onClick={() => window.open(msg.attachmentUrl || "", "_blank", "noopener,noreferrer")}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              src={msg.attachmentUrl}
                              alt={msg.content}
                              className="rounded-xl max-h-64 w-auto cursor-pointer"
                            />
                          </button>
                        )}
                        {msg.attachmentUrl && !isImage && (
                          <a
                            href={msg.attachmentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-2 mb-1.5 text-xs underline text-cyan-300 font-medium"
                          >
                            <FileText size={14} />
                            {msg.content}
                          </a>
                        )}
                        {!msg.attachmentUrl && (
                          <p className="leading-relaxed break-words">{msg.content}</p>
                        )}
                        <div className="flex items-center gap-1 justify-start mt-1 opacity-60 text-[10px]">
                          <span>{formatJalaliTime(msg.createdAt)}</span>
                          {personalEnabled && !msg.id.startsWith("tmp_") && <button type="button" disabled={personalBusy}
                            className="px-2 py-1 underline" onClick={() => void personalAction("hide-message", { messageId: msg.id })}>پنهان برای من</button>}
                          {isMine && !msg.id.startsWith("tmp_") && (msg.isRead ? <CheckCheck aria-label="خوانده شد" size={12}><title>{msg.readAt ? `خوانده شد ${formatJalaliTime(msg.readAt)}` : "خوانده شد"}</title></CheckCheck> : (msg.deliveredAt ? <CheckCheck className="opacity-60" aria-label="تحویل شد" size={12}><title>{`تحویل شد ${formatJalaliTime(msg.deliveredAt)}`}</title></CheckCheck> : <Check aria-label="ارسال شد" size={12} />))}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Input bar */}
              <div className="border-t border-border bg-surface-muted p-4">
                {failedSend?.conversationId === activeId && <button className="mb-2 text-xs text-accent" disabled={sending || !activeConv.canSend} onClick={() => submit(failedSend)}>ارسال دوبارهٔ پیام تأییدنشده</button>}
                <div className="flex items-center gap-2">
                  <button
                    className="shrink-0 cursor-pointer rounded-xl border border-border bg-surface p-2.5 text-text-muted transition-colors hover:border-border-light hover:text-text disabled:opacity-50"
                    aria-label="پیوست فایل"
                    disabled={uploading || sending || !activeConv.canSend}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Paperclip size={16} />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    aria-label="پیوست فایل به گفتگو"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={handleAttachment}
                  />
                  <input
                    type="text"
                    aria-label="نوشتن پیام"
                    value={newMessage}
                    onChange={(e) => { setNewMessage(e.target.value); presence.noteInput(Boolean(e.target.value.trim())); }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder={activeConv.isBlocked ? "این گفتگو مسدود شده است" : "پیام خود را بنویسید..."}
                    maxLength={2000}
                    disabled={!activeConv.canSend || accessDenied(messagesQuery.error)}
                    className="min-h-11 flex-1 rounded-xl border border-border bg-surface px-4 py-2.5 text-sm text-text outline-none placeholder:text-text-faint focus:border-accent"
                  />
                  <Button
                    onClick={handleSend}
                    loading={sending}
                    aria-label="ارسال پیام"
                    disabled={!newMessage.trim() || !activeConv.canSend || uploading || accessDenied(messagesQuery.error)}
                    size="sm"
                    className="cta-shine rounded-xl px-4 font-bold"
                  >
                    <Send size={15} />
                  </Button>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* Call modal */}
      <Modal open={callOpen} onClose={() => setCallOpen(false)} title="تماس تلفنی" size="sm">
        <div className="text-center space-y-4 py-3">
          {activeConv?.contactUnlocked && activeConv.counterpartPhone ? (
            <>
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/20 bg-accent/10 text-accent">
                <Phone size={24} />
              </div>
              <div>
                <div className="text-base font-bold text-text">{activeConv.participantName}</div>
                <div className="mt-1 text-sm font-bold text-info" dir="ltr">
                  {activeConv.counterpartPhone}
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <a href={`tel:${activeConv.counterpartPhone}`} className="flex-1">
                  <Button className="w-full">
                    <Phone size={14} className="ml-1" />
                    تماس مستقیم
                  </Button>
                </a>
                <Button variant="outline" onClick={() => void copyPhone(activeConv.counterpartPhone || "")}>
                  <Copy size={14} className="ml-1" />
                  کپی
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-warning/20 bg-warning/10 text-warning">
                <Ban size={24} />
              </div>
              <div>
                <div className="text-base font-bold text-text">اطلاعات تماس هنوز آزاد نشده است</div>
                <p className="mt-2 text-xs leading-relaxed text-text-muted">
                  اطلاعات تماس مستقیم فقط وقتی آزاد می‌شود که قرارداد، سیاست پرداخت و سیاست خدمت اجازه بدهند. پرداخت به‌تنهایی بلیت خرید تماس نیست.
                </p>
              </div>
              <Button variant="outline" className="w-full" onClick={() => setCallOpen(false)}>
                متوجه شدم
              </Button>
            </>
          )}
        </div>
      </Modal>

      {/* Report modal */}
      <Modal open={reportOpen} onClose={() => setReportOpen(false)} title="گزارش تخلف به داوری کاریکسو" size="md">
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-text-muted">
            لطفاً علت گزارش خود در مورد گفتگوی با {activeConv?.participantName} را شرح دهید.
          </p>
          <textarea
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            rows={4}
            placeholder="شرح تخلف یا مشکل..."
            className="w-full resize-none rounded-xl border border-border bg-surface-muted px-4 py-3 text-xs text-text outline-none focus:border-accent"
          aria-label="شرح تخلف یا مشکل" />
          <div className="flex gap-2">
            <Button className="flex-1 bg-red-600 hover:bg-red-500 text-xs font-bold rounded-xl" loading={reporting} onClick={handleReport}>
              <Flag size={14} className="ml-1" />
              ارسال گزارش به تیم پشتیبانی
            </Button>
            <Button variant="outline" className="border-zinc-800 text-xs rounded-xl" onClick={() => setReportOpen(false)}>انصراف</Button>
          </div>
        </div>
      </Modal>

    </div>
  );
}
