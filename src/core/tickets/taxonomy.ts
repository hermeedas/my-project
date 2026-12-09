// ─── KARIXO TICKET TAXONOMY (SINGLE SOURCE OF TRUTH) ───────────────────────
// One vocabulary shared by every surface that touches a support ticket:
//
//   • the public form          (/support)          → what a user may choose
//   • the customer thread      (/support/[id])
//   • the support desk         (/support/desk/tickets)
//   • the administration view  (/admin/tickets)
//   • the API                  (/api/tickets, /api/staff/tickets)
//
// It is deliberately PURE (no React, no DB, no `node:`) so the browser and the
// server validate with the exact same rules and can never disagree — the same
// approach the staff-password policy module uses.
//
// Nothing here is cosmetic: the category decides which team owns the ticket,
// the priority decides the SLA clock and the routing weight, and the status
// decides which transitions are legal.

export type TicketCategoryId =
  | "technical"
  | "financial"
  | "dispute"
  | "verification"
  | "account"
  | "order"
  | "other";

export type TicketTeam = "support" | "finance" | "moderation" | "admin";

export type TicketPriority = "low" | "normal" | "high" | "urgent";

export type TicketStatus =
  | "open"
  | "in_progress"
  | "waiting_user"
  | "resolved"
  | "closed";

export interface TicketCategoryDefinition {
  id: TicketCategoryId;
  /** Label shown to everyone (public, staff, admin). */
  label: string;
  /** One line under the label in the public picker. */
  description: string;
  /** Emoji used by the picker / list rows (no icon-font dependency). */
  icon: string;
  /** Team that owns the ticket — drives routing and the "team" filter. */
  team: TicketTeam;
  /** Priority applied when the user does not pick one. */
  defaultPriority: TicketPriority;
  /** Highest priority a public user may self-assign in this category. */
  maxUserPriority: TicketPriority;
  /** Requires a `relatedRequestId` (an order) to be filed. */
  requiresRequest?: boolean;
  /** Persian hint shown in the form when this category is selected. */
  hint?: string;
}

export const TICKET_CATEGORIES: readonly TicketCategoryDefinition[] = [
  {
    id: "dispute",
    label: "شکایت و داوری",
    description: "اختلاف با متخصص یا کارفرما، کیفیت کار، پرداخت بلوکه‌شده",
    icon: "⚖️",
    team: "moderation",
    defaultPriority: "high",
    maxUserPriority: "high",
    requiresRequest: true,
    hint: "برای ثبت شکایت، شناسه سفارش مرتبط الزامی است؛ پرونده به شورای داوری ارجاع می‌شود.",
  },
  {
    id: "financial",
    label: "مالی، پرداخت و تسویه",
    description: "شارژ ناموفق، برداشت، تسویه متخصص، فاکتور و بازگشت وجه",
    icon: "💳",
    team: "finance",
    defaultPriority: "high",
    maxUserPriority: "high",
    hint: "اگر پرداختی انجام شده، شناسه سفارش را در متن بنویسید تا سریع‌تر بررسی شود.",
  },
  {
    id: "technical",
    label: "فنی و عیب‌یابی",
    description: "خطا در سایت یا اپ، صفحه‌ای که باز نمی‌شود، مشکل ارسال پیام",
    icon: "🛠️",
    team: "support",
    defaultPriority: "normal",
    maxUserPriority: "high",
  },
  {
    id: "verification",
    label: "احراز هویت و مدارک",
    description: "تأیید مدارک، ویدیوی احراز هویت، نشان تخصص، رد شدن مدرک",
    icon: "🪪",
    team: "support",
    defaultPriority: "normal",
    maxUserPriority: "high",
  },
  {
    id: "account",
    label: "حساب کاربری و ورود",
    description: "کد تأیید نمی‌رسد، تغییر شماره، دسترسی به حساب، حذف حساب",
    icon: "🔐",
    team: "support",
    defaultPriority: "normal",
    maxUserPriority: "high",
  },
  {
    id: "order",
    label: "سفارش، پیشنهاد و قرارداد",
    description: "ثبت سفارش، انتخاب متخصص، لغو، زمان‌بندی و تحویل کار",
    icon: "📋",
    team: "support",
    defaultPriority: "normal",
    maxUserPriority: "high",
  },
  {
    id: "other",
    label: "سایر موارد",
    description: "هر موضوعی که در دسته‌های بالا جای نمی‌گیرد",
    icon: "💬",
    team: "support",
    defaultPriority: "low",
    maxUserPriority: "normal",
  },
] as const;

const CATEGORY_BY_ID = new Map<string, TicketCategoryDefinition>(
  TICKET_CATEGORIES.map((category) => [category.id, category])
);

/**
 * Legacy rows created before the taxonomy existed used `support`/`general`.
 * They still have to render with a sensible label, so they are aliased instead
 * of being treated as unknown.
 */
const LEGACY_CATEGORY_ALIASES: Readonly<Record<string, TicketCategoryId>> = {
  support: "other",
  general: "other",
  payment: "financial",
  refund: "financial",
  tech: "technical",
  bug: "technical",
  docs: "verification",
};

/** Default category for anything unknown (never throws). */
export const DEFAULT_TICKET_CATEGORY: TicketCategoryId = "other";

/** Resolve an arbitrary stored value to a known category id. */
export function normalizeTicketCategory(value: unknown): TicketCategoryId {
  if (typeof value !== "string") return DEFAULT_TICKET_CATEGORY;
  const key = value.trim().toLowerCase();
  if (CATEGORY_BY_ID.has(key)) return key as TicketCategoryId;
  return LEGACY_CATEGORY_ALIASES[key] ?? DEFAULT_TICKET_CATEGORY;
}

/** Full definition for a stored category value (always returns something). */
export function ticketCategory(value: unknown): TicketCategoryDefinition {
  return CATEGORY_BY_ID.get(normalizeTicketCategory(value)) ?? CATEGORY_BY_ID.get("other")!;
}

/** True when `value` is an id a *public form* is allowed to submit. */
export function isTicketCategory(value: unknown): value is TicketCategoryId {
  return typeof value === "string" && CATEGORY_BY_ID.has(value.trim().toLowerCase());
}

// ─── Priority ───────────────────────────────────────────────────────────────

export interface TicketPriorityDefinition {
  id: TicketPriority;
  label: string;
  /** Hours from creation until the first response is due. */
  slaHours: number;
  /** Badge tone used across the panels. */
  tone: "default" | "info" | "warning" | "danger";
  /** Routing weight — a heavier ticket nudges the load balancer. */
  weight: number;
}

export const TICKET_PRIORITIES: readonly TicketPriorityDefinition[] = [
  { id: "urgent", label: "فوری", slaHours: 2, tone: "danger", weight: 8 },
  { id: "high", label: "بالا", slaHours: 8, tone: "warning", weight: 4 },
  { id: "normal", label: "عادی", slaHours: 24, tone: "info", weight: 2 },
  { id: "low", label: "کم", slaHours: 72, tone: "default", weight: 1 },
] as const;

const PRIORITY_RANK: Record<TicketPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

export function isTicketPriority(value: unknown): value is TicketPriority {
  return typeof value === "string" && value in PRIORITY_RANK;
}

export function normalizeTicketPriority(value: unknown): TicketPriority {
  return isTicketPriority(value) ? value : "normal";
}

export function ticketPriority(value: unknown): TicketPriorityDefinition {
  const id = normalizeTicketPriority(value);
  return TICKET_PRIORITIES.find((p) => p.id === id) ?? TICKET_PRIORITIES[2];
}

/** True when `candidate` is at most as urgent as `ceiling`. */
export function priorityWithin(candidate: TicketPriority, ceiling: TicketPriority): boolean {
  return PRIORITY_RANK[candidate] <= PRIORITY_RANK[ceiling];
}

/** Raise a priority to at least `floor` (used by the dispute/financial rules). */
export function raisePriority(current: TicketPriority, floor: TicketPriority): TicketPriority {
  return PRIORITY_RANK[current] >= PRIORITY_RANK[floor] ? current : floor;
}

// ─── Status ─────────────────────────────────────────────────────────────────

export interface TicketStatusDefinition {
  id: TicketStatus;
  label: string;
  /** Status shown to the customer (softer wording than the internal one). */
  customerLabel: string;
  tone: "default" | "info" | "warning" | "success" | "danger";
  /** Statuses a ticket may move to from here. */
  next: readonly TicketStatus[];
  /** Counted as "needs a human right now" in the queue / workload maths. */
  openBucket: boolean;
  /** Automatic ticket is finished for SLA and load purposes. */
  terminal: boolean;
}

export const TICKET_STATUSES: readonly TicketStatusDefinition[] = [
  {
    id: "open",
    label: "باز / در صف",
    customerLabel: "در صف بررسی",
    tone: "danger",
    next: ["in_progress", "waiting_user", "resolved", "closed"],
    openBucket: true,
    terminal: false,
  },
  {
    id: "in_progress",
    label: "در حال بررسی",
    customerLabel: "در حال بررسی",
    tone: "info",
    next: ["waiting_user", "resolved", "closed"],
    openBucket: true,
    terminal: false,
  },
  {
    id: "waiting_user",
    label: "منتظر پاسخ کاربر",
    customerLabel: "منتظر پاسخ شما",
    tone: "warning",
    next: ["in_progress", "resolved", "closed"],
    openBucket: false,
    terminal: false,
  },
  {
    id: "resolved",
    label: "حل شده",
    customerLabel: "حل شده",
    tone: "success",
    next: ["closed", "in_progress", "open"],
    openBucket: false,
    terminal: false,
  },
  {
    id: "closed",
    label: "بسته شده",
    customerLabel: "بسته شده",
    tone: "default",
    next: ["open", "in_progress"],
    openBucket: false,
    terminal: true,
  },
] as const;

const STATUS_BY_ID = new Map<string, TicketStatusDefinition>(
  TICKET_STATUSES.map((status) => [status.id, status])
);

export function isTicketStatus(value: unknown): value is TicketStatus {
  return typeof value === "string" && STATUS_BY_ID.has(value);
}

export function ticketStatus(value: unknown): TicketStatusDefinition {
  return STATUS_BY_ID.get(String(value)) ?? STATUS_BY_ID.get("open")!;
}

/** May a staff member move a ticket from `from` to `to`? */
export function canTransition(from: unknown, to: unknown): boolean {
  if (!isTicketStatus(from) || !isTicketStatus(to)) return false;
  if (from === to) return true;
  return ticketStatus(from).next.includes(to);
}

/** Status a ticket gets when the customer replies. */
export function statusAfterCustomerReply(current: unknown): TicketStatus {
  if (!isTicketStatus(current)) return "open";
  // A closed/resolved ticket is re-opened by a new customer message; anything
  // already in the queue goes back to "open" so it becomes visible/actionable.
  return current === "closed" || current === "resolved" ? "open" : "open";
}

// ─── Teams ──────────────────────────────────────────────────────────────────

export interface TicketTeamDefinition {
  id: TicketTeam;
  label: string;
  /** Roles that may take ownership of this team's tickets. */
  roles: readonly string[];
}

export const TICKET_TEAMS: readonly TicketTeamDefinition[] = [
  { id: "support", label: "پشتیبانی", roles: ["support_agent", "admin", "super_admin"] },
  { id: "finance", label: "مالی", roles: ["support_agent", "financial_manager", "admin", "super_admin"] },
  { id: "moderation", label: "نظارت و داوری", roles: ["support_agent", "moderator", "admin", "super_admin"] },
  { id: "admin", label: "مدیریت", roles: ["admin", "super_admin"] },
] as const;

export function isTicketTeam(value: unknown): value is TicketTeam {
  return typeof value === "string" && TICKET_TEAMS.some((team) => team.id === value);
}

export function ticketTeam(value: unknown): TicketTeamDefinition {
  return TICKET_TEAMS.find((team) => team.id === value) ?? TICKET_TEAMS[0];
}

/** Team that owns a category (routing default). */
export function teamForCategory(value: unknown): TicketTeam {
  return ticketCategory(value).team;
}

/**
 * Roles that form the assignment pool for a ticket.
 *
 * A ticket is handed to a *person*, never to a role: the pool is the union of
 * the team's eligible roles, so "who can take this" and "who is allowed to see
 * it" stay one decision.
 */
export function assignmentPoolRoles(team: TicketTeam): readonly string[] {
  return ticketTeam(team).roles;
}

// ─── SLA ────────────────────────────────────────────────────────────────────

export type SlaState = "on_track" | "due_soon" | "breached" | "met" | "none";

/** First-response deadline for a ticket created at `createdAt`. */
export function slaDueAt(priority: unknown, createdAt: Date): Date {
  const { slaHours } = ticketPriority(priority);
  return new Date(createdAt.getTime() + slaHours * 60 * 60 * 1000);
}

/**
 * SLA state of one ticket.
 *
 * A met SLA is decided by `firstResponseAt`: the first staff reply stops the
 * clock, so the number never keeps growing after the customer was answered.
 */
export function slaState(input: {
  dueAt: Date | string | null | undefined;
  firstResponseAt: Date | string | null | undefined;
  now?: Date;
}): SlaState {
  if (!input.dueAt) return "none";
  const due = new Date(input.dueAt).getTime();
  if (Number.isNaN(due)) return "none";
  if (input.firstResponseAt) {
    const first = new Date(input.firstResponseAt).getTime();
    return first <= due ? "met" : "breached";
  }
  const now = (input.now ?? new Date()).getTime();
  if (now >= due) return "breached";
  if (due - now <= 60 * 60 * 1000) return "due_soon";
  return "on_track";
}

// ─── Public form contract ───────────────────────────────────────────────────

export interface TicketDraftInput {
  subject: unknown;
  description: unknown;
  category: unknown;
  priority?: unknown;
  relatedRequestId?: unknown;
}

export interface TicketDraft {
  subject: string;
  description: string;
  category: TicketCategoryId;
  priority: TicketPriority;
  relatedRequestId: string | null;
  team: TicketTeam;
}

/**
 * Validate and normalize a draft submitted by a customer.
 *
 * Returns the exact strings the API stores + the field errors the form shows,
 * so the browser can pre-validate with the same rules the server enforces.
 */
export function validateTicketDraft(
  input: TicketDraftInput
): { ok: true; draft: TicketDraft } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  if (subject.length < 4) errors.subject = "عنوان باید حداقل ۴ کاراکتر باشد";
  else if (subject.length > 500) errors.subject = "عنوان نباید بیشتر از ۵۰۰ کاراکتر باشد";
  else if (subject.includes("\0")) errors.subject = "عنوان شامل نویسه نامعتبر است";

  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (description.length < 10) errors.description = "شرح مشکل باید حداقل ۱۰ کاراکتر باشد";
  else if (description.length > 5000) errors.description = "شرح مشکل نباید بیشتر از ۵۰۰۰ کاراکتر باشد";
  else if (description.includes("\0")) errors.description = "شرح مشکل شامل نویسه نامعتبر است";

  if (!isTicketCategory(input.category)) {
    // This is the exact failure the old form hid: an empty picker used to
    // submit `""` and the API silently stored "other".
    errors.category = "دسته‌بندی موضوع را انتخاب کنید";
  }

  const category = ticketCategory(input.category);
  const requested = isTicketPriority(input.priority) ? input.priority : category.defaultPriority;
  const priority = priorityWithin(requested, category.maxUserPriority)
    ? requested
    : category.maxUserPriority;

  const rawRequest = input.relatedRequestId;
  const relatedRequestId = (typeof rawRequest === "string" ? rawRequest.trim() : "") || null;
  if ((rawRequest != null && typeof rawRequest !== "string") ||
      (relatedRequestId && (relatedRequestId.length > 255 || relatedRequestId.includes("\0")))) {
    errors.relatedRequestId = "شناسه سفارش معتبر نیست";
  } else if (category.requiresRequest && !relatedRequestId) {
    errors.relatedRequestId = "برای این دسته‌بندی، شناسه سفارش مرتبط الزامی است";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    draft: {
      subject,
      description,
      category: category.id,
      priority,
      relatedRequestId,
      team: category.team,
    },
  };
}

// ─── Presentation helpers (shared by all three surfaces) ────────────────────

/** Categories offered by the public form, in display order. */
export const PUBLIC_TICKET_CATEGORIES = TICKET_CATEGORIES;

/** Priorities a customer may choose in the form. */
export const PUBLIC_TICKET_PRIORITIES: readonly TicketPriorityDefinition[] = TICKET_PRIORITIES.filter(
  (priority) => priority.id !== "urgent"
);

/** `{ id, label, sublabel, icon }` ready for <SearchPicker>. */
export function ticketCategoryOptions(): Array<{
  id: TicketCategoryId;
  label: string;
  sublabel: string;
  icon: string;
}> {
  return TICKET_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    sublabel: category.description,
    icon: category.icon,
  }));
}
