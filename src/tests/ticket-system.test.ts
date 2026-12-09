// ─── KARIXO UNIFIED TICKET SYSTEM REGRESSION SUITE ────────────────────────
// Locks in the contract of the ticket overhaul:
//
//   1. ONE taxonomy      — the public form, the customer thread, both desks and
//                          the API validate with the same module, so a category
//                          can never be silently rewritten to "other" again.
//   2. ONE status graph  — only the legal transitions are accepted.
//   3. ONE SLA clock     — the deadline comes from the priority and stops at
//                          the first staff reply.
//   4. FAIR distribution — the least-loaded agent wins, never-assigned agents
//                          break ties, the picker is deterministic.
//   5. SEPARATED paths   — customers can only reply (never write an internal
//                          note, never mutate the queue); staff actions are
//                          behind `support.tickets.manage`.
//
// Part A is pure (no DB). Part B drives the real route handlers against the
// database, so it needs DATABASE_URL / .env.local.

import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { users, clientProfiles, tickets, ticketMessages } from "@/db/schema";
import { createSession, SESSION_COOKIE } from "@/app/api/_lib/session-manager";
import { POST as createTicket, GET as listMyTickets } from "@/app/api/tickets/route";
import { GET as customerDetail, POST as customerReply } from "@/app/api/tickets/[id]/route";
import { GET as staffQueue } from "@/app/api/staff/tickets/route";
import { GET as staffDetail, PATCH as staffAction } from "@/app/api/staff/tickets/[id]/route";
import { POST as staffMessage } from "@/app/api/staff/tickets/[id]/messages/route";
import { GET as ticketOversight } from "@/app/api/staff/tickets/oversight/route";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { ASSIGNABLE_ROLES, pickLeastLoaded, type AgentLoad } from "@/services/tickets/ticket-routing";
import {
  PUBLIC_TICKET_PRIORITIES,
  assignmentPoolRoles,
  TICKET_CATEGORIES,
  canTransition,
  slaDueAt,
  slaState,
  statusAfterCustomerReply,
  ticketCategory,
  ticketCategoryOptions,
  ticketPriority,
  ticketStatus,
  ticketTeam,
  validateTicketDraft,
} from "@/core/tickets/taxonomy";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

function phoneFromId(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `0937${String(h).padStart(7, "0")}`;
}

function fixtureRequest(token: string | null, body?: unknown, query: Record<string, string> = {}): NextRequest {
  const url = new URL("http://localhost/api/tickets");
  url.search = new URLSearchParams(query).toString();
  const sendBody = body !== undefined && Object.keys(query).length === 0;
  const req = new NextRequest(url, sendBody ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  if (token) req.cookies.set(SESSION_COOKIE, token);
  return req;
}

const src = (...segments: string[]) => readFileSync(join(process.cwd(), "src", ...segments), "utf8");

async function main() {
  console.log("\n🎫 Karixo Unified Ticket System Tests");
  console.log("===================================================");

  // ── Part A. Taxonomy (single source of truth) ───────────────────────────
  check("taxonomy exposes exactly one entry per category", TICKET_CATEGORIES.length === 7);
  check(
    "category ids are unique",
    new Set(TICKET_CATEGORIES.map((c) => c.id)).size === TICKET_CATEGORIES.length
  );
  check(
    "every category is complete (label, description, icon, team, defaults)",
    TICKET_CATEGORIES.every(
      (c) =>
        c.label.length > 0 &&
        c.description.length > 0 &&
        c.icon.length > 0 &&
        ["support", "finance", "moderation", "admin"].includes(c.team) &&
        Boolean(c.defaultPriority) &&
        Boolean(c.maxUserPriority)
    )
  );
  check(
    "picker options are derived 1:1 from the taxonomy (icon + hint included)",
    ticketCategoryOptions().length === TICKET_CATEGORIES.length &&
      ticketCategoryOptions().every((o) => o.label && o.sublabel && o.icon)
  );
  check(
    "unknown categories never throw and fall back to «other»",
    ticketCategory("not-a-category").id === "other" && ticketCategory(undefined).id === "other"
  );
  check(
    "legacy category aliases still resolve to the new taxonomy",
    ticketCategory("payment").id === "financial" &&
      ticketCategory("bug").id === "technical" &&
      ticketCategory("docs").id === "verification"
  );
  check(
    "dispute is the only category that requires a related order",
    TICKET_CATEGORIES.filter((c) => c.requiresRequest).map((c) => c.id).join(",") === "dispute"
  );

  // ── Part A. Draft validation (the old form's failure mode) ──────────────
  const empty = validateTicketDraft({ subject: "", description: "", category: "" });
  check("an empty draft is rejected", empty.ok === false);
  check(
    "an empty category is an explicit error (never silently stored as «other»)",
    empty.ok === false && Boolean(empty.errors.category)
  );
  check(
    "short subject/description are rejected",
    empty.ok === false && Boolean(empty.errors.subject) && Boolean(empty.errors.description)
  );

  const disputeNoRequest = validateTicketDraft({
    subject: "شکایت از کیفیت کار",
    description: "کار انجام‌شده مطابق توافق نبود و نیاز به داوری دارد.",
    category: "dispute",
  });
  check(
    "a dispute without an order id is rejected",
    disputeNoRequest.ok === false && Boolean(disputeNoRequest.errors.relatedRequestId)
  );

  const disputeWithRequest = validateTicketDraft({
    subject: "شکایت از کیفیت کار",
    description: "کار انجام‌شده مطابق توافق نبود و نیاز به داوری دارد.",
    category: "dispute",
    relatedRequestId: "req_test_123",
  });
  check(
    "a dispute with an order id is accepted, routed to moderation and escalated",
    disputeWithRequest.ok === true &&
      disputeWithRequest.draft.team === "moderation" &&
      disputeWithRequest.draft.priority === "high" &&
      disputeWithRequest.draft.relatedRequestId === "req_test_123"
  );

  const escalation = validateTicketDraft({
    subject: "می‌خواهم فوری رسیدگی شود",
    description: "این موضوع برای من بسیار فوری است و باید امروز حل شود.",
    category: "other",
    priority: "urgent",
  });
  check(
    "a user cannot self-assign «urgent» (clamped to the category ceiling)",
    escalation.ok === true && escalation.draft.priority === "normal"
  );
  check(
    "the public priority list never offers «urgent»",
    PUBLIC_TICKET_PRIORITIES.every((p) => p.id !== "urgent") && PUBLIC_TICKET_PRIORITIES.length === 3
  );

  // ── Part A. Status graph ────────────────────────────────────────────────
  check("open → in_progress is legal", canTransition("open", "in_progress"));
  check("open → resolved is legal", canTransition("open", "resolved"));
  check("a status may stay unchanged", canTransition("open", "open"));
  check("resolved → waiting_user is illegal", !canTransition("resolved", "waiting_user"));
  check("closed → resolved is illegal", !canTransition("closed", "resolved"));
  check("closed → open is legal (re-open)", canTransition("closed", "open"));
  check("unknown statuses are never legal", !canTransition("bogus", "open"));
  check(
    "a customer reply always puts the ticket back in the queue",
    statusAfterCustomerReply("closed") === "open" &&
      statusAfterCustomerReply("resolved") === "open" &&
      statusAfterCustomerReply("in_progress") === "open"
  );
  check(
    "every status has an internal and a customer-facing label",
    ["open", "in_progress", "waiting_user", "resolved", "closed"].every((s) => {
      const def = ticketStatus(s);
      return def.id === s && def.label.length > 0 && def.customerLabel.length > 0 && def.tone.length > 0;
    })
  );

  // ── Part A. SLA clock ───────────────────────────────────────────────────
  const created = new Date("2026-01-01T00:00:00.000Z");
  const hoursTo = (priority: string) =>
    (slaDueAt(priority, created).getTime() - created.getTime()) / 3_600_000;
  check(
    "the deadline follows the priority (2 / 8 / 24 / 72h)",
    hoursTo("urgent") === 2 && hoursTo("high") === 8 && hoursTo("normal") === 24 && hoursTo("low") === 72
  );

  const now = new Date("2026-01-01T10:00:00.000Z");
  check(
    "no deadline → no SLA state",
    slaState({ dueAt: null, firstResponseAt: null, now }) === "none"
  );
  check(
    "a deadline hours away is on track",
    slaState({ dueAt: "2026-01-01T18:00:00.000Z", firstResponseAt: null, now }) === "on_track"
  );
  check(
    "under an hour left is «due soon»",
    slaState({ dueAt: "2026-01-01T10:45:00.000Z", firstResponseAt: null, now }) === "due_soon"
  );
  check(
    "a passed deadline is breached",
    slaState({ dueAt: "2026-01-01T09:00:00.000Z", firstResponseAt: null, now }) === "breached"
  );
  check(
    "an answered ticket is met, and a late answer is breached",
    slaState({
      dueAt: "2026-01-01T09:00:00.000Z",
      firstResponseAt: "2026-01-01T08:30:00.000Z",
      now,
    }) === "met" &&
      slaState({
        dueAt: "2026-01-01T09:00:00.000Z",
        firstResponseAt: "2026-01-01T09:30:00.000Z",
        now,
      }) === "breached"
  );

  // ── Part A. Fair distribution ───────────────────────────────────────────
  const agent = (userId: string, weight: number, lastAssignedAt: string | null): AgentLoad => ({
    userId,
    firstName: "کارشناس",
    lastName: userId,
    role: "support_agent",
    openCount: weight,
    weight,
    lastAssignedAt,
  });

  const picked = pickLeastLoaded(
    [agent("u_a", 9, null), agent("u_b", 2, "2026-01-01T09:00:00.000Z"), agent("u_c", 5, null)],
    { priority: "normal" }
  );
  check("the least-loaded agent receives the ticket", picked?.userId === "u_b", picked);

  const tie = pickLeastLoaded(
    [agent("u_b", 3, "2026-01-01T09:00:00.000Z"), agent("u_a", 3, null)],
    { priority: "high" }
  );
  check("on equal load the agent who waited longest wins", tie?.userId === "u_a", tie);

  const deterministic = pickLeastLoaded(
    [agent("u_c", 1, null), agent("u_a", 1, null), agent("u_b", 1, null)],
    {}
  );
  check("a full tie is deterministic (stable by id)", deterministic?.userId === "u_a", deterministic);

  const excluded = pickLeastLoaded([agent("u_a", 1, null), agent("u_b", 2, null)], {
    exclude: ["u_a"],
  });
  check("an excluded agent is never picked", excluded?.userId === "u_b", excluded);
  check("an empty pool returns null instead of throwing", pickLeastLoaded([]) === null);

  check(
    "the support pool is limited to ticket-owning staff roles",
    assignmentPoolRoles("support").every((r) =>
      ["support_agent", "admin", "super_admin"].includes(r)
    ) && assignmentPoolRoles("support").includes("support_agent")
  );
  // A team may name a role that only *escalates* the ticket (financial_manager
  // for finance, moderator for moderation). Those roles never own a ticket, so
  // the router intersects the team pool with ASSIGNABLE_ROLES before querying.
  check(
    "only assignable roles ever come out of a team pool",
    ["support", "finance", "moderation", "admin"].every((team) =>
      assignmentPoolRoles(team as never)
        .filter((r) => (ASSIGNABLE_ROLES as readonly string[]).includes(r))
        .every((r) => ["support_agent", "admin", "super_admin"].includes(r))
    ) && !(ASSIGNABLE_ROLES as readonly string[]).includes("financial_manager")
  );
  check(
    "every ticket team is a real team definition",
    TICKET_CATEGORIES.every((c) => ticketTeam(c.team).id === c.team)
  );
  check(
    "urgent weighs more than low in the router",
    ticketPriority("urgent").weight > ticketPriority("normal").weight &&
      ticketPriority("normal").weight > ticketPriority("low").weight
  );

  // ── Part A. Route-level contracts (static) ──────────────────────────────
  const staffQueueSrc = src("app", "api", "staff", "tickets", "route.ts");
  const staffDetailSrc = src("app", "api", "staff", "tickets", "[id]", "route.ts");
  const staffMessagesSrc = src("app", "api", "staff", "tickets", "[id]", "messages", "route.ts");
  const rebalanceSrc = src("app", "api", "staff", "tickets", "rebalance", "route.ts");
  const customerDetailSrc = src("app", "api", "tickets", "[id]", "route.ts");
  const customerCreateSrc = src("app", "api", "tickets", "route.ts");
  const ticketOversightSrc = src("app", "api", "staff", "tickets", "oversight", "route.ts");

  check(
    "every staff ticket route is behind the staff permission gate",
    [staffQueueSrc, staffDetailSrc, staffMessagesSrc, rebalanceSrc].every(
      (s) => s.includes('withStaffAccess(req, "support.tickets.manage"')
    )
  );
  check(
    "no staff ticket route takes the role from the request",
    [staffQueueSrc, staffDetailSrc, staffMessagesSrc, rebalanceSrc].every(
      (s) => !/body\.role|searchParams\.get\("role"\)/.test(s)
    )
  );
  check(
    "a customer can never write an internal note through the customer route",
    customerDetailSrc.includes("internal: false") && !/body\.internal/.test(customerDetailSrc)
  );
  check(
    "ticket creation validates with the shared taxonomy (no local category list)",
    customerCreateSrc.includes("validateTicketDraft(") &&
      customerCreateSrc.includes("@/core/tickets/taxonomy")
  );
  check(
    "ticket creation still promotes a dispute into the arbitration table",
    customerCreateSrc.includes(".insert(disputes)") && customerCreateSrc.includes('category === "dispute"')
  );
  check(
    "ticket creation routes the new ticket to an agent",
    customerCreateSrc.includes("autoAssignTicket(")
  );
  check(
    "rebalancing the queue is limited to admin + super_admin",
    /admin|super_admin/.test(rebalanceSrc) && /rebalanceQueue\(/.test(rebalanceSrc)
  );
  check(
    "the public form no longer keeps its own category list",
    !/const CATEGORIES\s*=/.test(src("app", "support", "page.tsx"))
  );
  check(
    "the public form renders the category as always-visible taxonomy cards",
    src("app", "support", "page.tsx").includes("TicketCategoryField") &&
      src("app", "support", "page.tsx").includes("TicketPriorityField")
  );
  check(
    "the category field is fed by the taxonomy (no second list of categories)",
    src("components", "tickets", "TicketCategoryField.tsx").includes("TICKET_CATEGORIES") &&
      src("components", "tickets", "TicketCategoryField.tsx").includes("PUBLIC_TICKET_PRIORITIES")
  );
  check(
    "the oversight endpoint is restricted to supervisors (admin / super_admin)",
    ticketOversightSrc.includes("SUPERVISOR_ROLES") &&
      ticketOversightSrc.includes('"super_admin"') &&
      ticketOversightSrc.includes('withStaffAccess(req, "support.tickets.manage"')
  );
  check(
    "the ticket history is written by the service, not the UI",
    src("services", "tickets", "ticket-service.ts").includes("recordTicketEvent(") &&
      src("services", "tickets", "ticket-routing.ts").includes("recordTicketEvent(")
  );
  check(
    "an internal note is recorded as staff-only history",
    src("services", "tickets", "ticket-events.ts").includes('case "internal_note":') &&
      src("services", "tickets", "ticket-events.ts").includes("return \"staff\"")
  );
  const agentTicketSource = src("core", "agent", "realAiAgent.ts");
  check(
    "the AI support-ticket tool validates the taxonomy and commits its creation event",
    agentTicketSource.includes("validateTicketDraft(") &&
      agentTicketSource.includes("recordTicketEvent({") &&
      agentTicketSource.includes("autoAssignTicket({") &&
      src("services", "tickets", "ticket-routing.ts").includes("karixo_rls_ticket_least_loaded_agent")
  );

  // ── Part B. Live behaviour against the database ────────────────────────
  if (!process.env.DATABASE_URL) {
    console.log("\n⚠️  DATABASE_URL missing — skipping the live database section");
  } else {
    await ensureTicketSchema();

    const STAMP = Date.now();
    const clientId = `usr_tk_client_${STAMP}`;
    const agentId = `usr_tk_agent_${STAMP}`;
    const outsiderId = `usr_tk_outsider_${STAMP}`;
    const subject = `تست سیستم تیکت ${STAMP}`;
    let ticketId: string | null = null;

    try {
      await db.insert(users).values([
        { id: clientId, phone: phoneFromId(clientId), firstName: "مشتری", lastName: "تست", role: "client" },
        { id: agentId, phone: phoneFromId(agentId), firstName: "پشتیبان", lastName: "تست", role: "support_agent" },
        { id: outsiderId, phone: phoneFromId(outsiderId), firstName: "خارجی", lastName: "تست", role: "client" },
      ]);
      await db.insert(clientProfiles).values({ id: `cli_${clientId}`, userId: clientId });

      const clientSession = await createSession({ userId: clientId, ip: "5.5.5.5", userAgent: "test" });
      const agentSession = await createSession({ userId: agentId, ip: "6.6.6.6", userAgent: "test" });
      const outsiderSession = await createSession({ userId: outsiderId, ip: "7.7.7.7", userAgent: "test" });

      // 1) Customer files a ticket.
      const createdRes = await createTicket(
        fixtureRequest(clientSession.token, {
          subject,
          description: "شرح کامل مشکل برای تست موتور تیکت؛ این متن باید معتبر باشد.",
          category: "technical",
          priority: "high",
        })
      );
      const createdBody = await createdRes.json();
      ticketId = createdBody?.data?.id ?? null;

      check("POST /api/tickets creates the ticket", createdRes.status === 201 && Boolean(ticketId));
      check(
        "the stored ticket carries category, priority, team and the SLA deadline",
        createdBody?.data?.category === "technical" &&
          createdBody?.data?.priority === "high" &&
          createdBody?.data?.team === "support" &&
          Boolean(createdBody?.data?.slaDueAt)
      );

      // 2) An invalid draft is refused by the API, not silently repaired.
      const invalidRes = await createTicket(
        fixtureRequest(clientSession.token, { subject: "کوتاه", description: "کم", category: "" })
      );
      check("POST /api/tickets rejects an invalid draft (400)", invalidRes.status === 400);

      // 3) The customer list is enriched with the taxonomy labels.
      const myRes = await listMyTickets(fixtureRequest(clientSession.token));
      const myBody = await myRes.json();
      const mine = (myBody?.data ?? []).find((t: any) => t.id === ticketId);
      check(
        "GET /api/tickets returns the new ticket with human labels",
        myRes.status === 200 &&
          Boolean(mine) &&
          mine.categoryLabel === ticketCategory("technical").label &&
          mine.statusLabel === ticketStatus(mine.status).label &&
          mine.priorityLabel === ticketPriority("high").label &&
          ["open", "in_progress"].includes(mine.status)
      );

      // 4) The staff queue sees it and reports the workload.
      const queueRes = await staffQueue(fixtureRequest(agentSession.token, {}, { q: String(STAMP) }));
      const queueBody = await queueRes.json();
      const queueRow = (queueBody?.data?.tickets ?? []).find((t: any) => t.id === ticketId);
      check(
        "GET /api/staff/tickets returns the queue with stats + workload",
        queueRes.status === 200 &&
          Boolean(queueRow) &&
          typeof queueBody?.data?.stats?.total === "number" &&
          Array.isArray(queueBody?.data?.workload) &&
          queueBody?.data?.viewer?.id === agentId
      );
      check(
        "the staff row exposes the SLA state and the owner",
        ["on_track", "due_soon", "breached", "met", "none"].includes(queueRow?.sla) &&
          "assignee" in (queueRow ?? {})
      );

      const publicStaffDetail = await customerDetail(fixtureRequest(agentSession.token), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      check("staff cannot bypass the guarded desk through customer ticket detail", publicStaffDetail.status === 403);
      const publicStaffReply = await customerReply(fixtureRequest(agentSession.token, { content: "wrong surface" }), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      check("staff cannot reply to another user's ticket through the customer route", publicStaffReply.status === 403);

      // 5) A customer cannot enter the staff surface.
      const forbiddenRes = await staffQueue(fixtureRequest(outsiderSession.token, {}, { q: String(STAMP) }));
      check("a customer is refused by the staff queue (403)", forbiddenRes.status === 403);

      // 6) Manual claim.
      await staffAction(fixtureRequest(agentSession.token, { action: "release" }), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      const claimRes = await staffAction(
        fixtureRequest(agentSession.token, { action: "claim" }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      const claimBody = await claimRes.json();
      check(
        "a staff member can claim the ticket",
        claimRes.status === 200 && claimBody?.data?.detail?.assignee?.id === agentId,
        claimBody?.message
      );

      // 7) Internal notes stay internal.
      const noteRes = await staffMessage(
        fixtureRequest(agentSession.token, { content: "یادداشت داخلی: مشتری قبلاً هم تماس گرفته.", internal: true }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check("a staff member can write an internal note", noteRes.status === 200);

      const customerView = await customerDetail(fixtureRequest(clientSession.token), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      const customerViewBody = await customerView.json();
      const staffView = await staffDetail(fixtureRequest(agentSession.token), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      const staffViewBody = await staffView.json();

      check(
        "the customer thread never contains the internal note",
        customerView.status === 200 &&
          (customerViewBody?.data?.messages ?? []).every((m: any) => !m.isInternal) &&
          !(customerViewBody?.data?.messages ?? []).some((m: any) => /یادداشت داخلی/.test(m.content))
      );
      check(
        "the staff thread contains the internal note",
        (staffViewBody?.data?.messages ?? []).some((m: any) => m.isInternal)
      );
      // ── History ledger: the customer sees the public record only ────────
      const customerHistory = (customerViewBody?.data?.history ?? []) as Array<{
        type: string;
        visibility: string;
        note: string | null;
      }>;
      const staffHistory = (staffViewBody?.data?.history ?? []) as Array<{
        type: string;
        visibility: string;
        note: string | null;
      }>;

      check(
        "the ticket records its creation in the history",
        customerHistory.some((event) => event.type === "created")
      );
      check(
        "the customer history never contains an internal event",
        customerHistory.length > 0 && customerHistory.every((event) => event.visibility === "public")
      );
      check(
        "the customer history never leaks the internal note text",
        !customerHistory.some((event) => (event.note ?? "").includes("یادداشت داخلی"))
      );
      check(
        "staff history contains the internal note row",
        staffHistory.some(
          (event) => event.type === "internal_note" && (event.note ?? "").includes("یادداشت داخلی")
        )
      );
      check(
        "staff history records the claim",
        staffHistory.some((event) => event.type === "claimed" || event.type === "assigned")
      );

      // ── Oversight: supervisors only ─────────────────────────────────────
      const oversightForbidden = await ticketOversight(fixtureRequest(agentSession.token, {}, { days: "7" }));
      check("a support agent cannot read the oversight dashboard (403)", oversightForbidden.status === 403);

      check(
        "a customer cannot open someone else's ticket (404/403)",
        (
          await customerDetail(fixtureRequest(outsiderSession.token), {
            params: Promise.resolve({ id: String(ticketId) }),
          })
        ).status >= 403
      );

      // 8) A public staff reply stops the first-response clock.
      const replyByStaff = await staffMessage(
        fixtureRequest(agentSession.token, { content: "سلام، در حال بررسی موضوع هستیم.", internal: false }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check("a staff member can post a public reply", replyByStaff.status === 200);

      const afterReply = await customerDetail(fixtureRequest(clientSession.token), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      const afterReplyBody = await afterReply.json();
      check(
        "the first staff reply stops the SLA clock",
        Boolean(afterReplyBody?.data?.firstResponseAt) &&
          ["met", "breached"].includes(afterReplyBody?.data?.sla) &&
          afterReplyBody?.data?.status === "waiting_user",
        afterReplyBody?.data?.sla
      );

      // 9) Status transitions are enforced by the server.
      const resolveRes = await staffAction(
        fixtureRequest(agentSession.token, { action: "status", status: "resolved" }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check("a staff member can resolve the ticket", resolveRes.status === 200);

      const illegalRes = await staffAction(
        fixtureRequest(agentSession.token, { action: "status", status: "waiting_user" }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check(
        "an illegal transition is refused (resolved → waiting_user)",
        illegalRes.status >= 400 && illegalRes.status < 500,
        illegalRes.status
      );

      // 10) A customer reply re-opens the ticket.
      const replyRes = await customerReply(
        fixtureRequest(clientSession.token, { content: "مشکل هنوز حل نشده است؛ لطفاً دوباره بررسی کنید." }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check("a customer can reply to their ticket", replyRes.status === 200);

      const reopened = await customerDetail(fixtureRequest(clientSession.token), {
        params: Promise.resolve({ id: String(ticketId) }),
      });
      const reopenedBody = await reopened.json();
      check(
        "the customer reply re-opens the resolved ticket",
        reopenedBody?.data?.status === "open",
        reopenedBody?.data?.status
      );

      // ── Oversight payload for a supervisor ──────────────────────────────
      const supervisorId = `usr_tk_super_${STAMP}`;
      await db.insert(users).values({
        id: supervisorId,
        phone: phoneFromId(supervisorId),
        firstName: "مدیر",
        lastName: "ارشد",
        role: "super_admin",
      });
      const supervisorSession = await createSession({ userId: supervisorId, ip: "8.8.8.8", userAgent: "test" });
      const oversightRes = await ticketOversight(fixtureRequest(supervisorSession.token, {}, { days: "7" }));
      const oversightBody = await oversightRes.json();
      const oversightData = oversightBody?.data;

      check(
        "a supervisor receives the oversight payload",
        oversightRes.status === 200 &&
          typeof oversightData?.totals?.active === "number" &&
          Array.isArray(oversightData?.agents) &&
          Array.isArray(oversightData?.escalations) &&
          Array.isArray(oversightData?.ageing) &&
          Array.isArray(oversightData?.activity?.feed),
        oversightBody?.message
      );
      check(
        "the oversight payload counts the agent who did the work",
        (oversightData?.agents ?? []).some(
          (agent: { userId: string; repliesInWindow: number }) =>
            agent.userId === agentId && agent.repliesInWindow >= 1
        )
      );
      check(
        "the oversight activity feed contains the internal note (supervisor scope)",
        (oversightData?.activity?.feed ?? []).some(
          (event: { ticketId: string; type: string }) =>
            event.ticketId === ticketId && event.type === "internal_note"
        )
      );

      await db.delete(users).where(inArray(users.id, [supervisorId]));

      // 11) A customer can never run a queue action.
      const customerPatch = await staffAction(
        fixtureRequest(outsiderSession.token, { action: "status", status: "closed" }),
        { params: Promise.resolve({ id: String(ticketId) }) }
      );
      check("a customer cannot run a staff queue action (403)", customerPatch.status === 403);
    } catch (err) {
      check("live ticket flow completed without an exception", false, err);
    } finally {
      try {
        if (ticketId) {
          await db.delete(ticketMessages).where(inArray(ticketMessages.ticketId, [ticketId]));
          await db.delete(tickets).where(inArray(tickets.id, [ticketId]));
        }
        await db.delete(tickets).where(inArray(tickets.userId, [clientId, agentId, outsiderId]));
        await db.delete(clientProfiles).where(inArray(clientProfiles.userId, [clientId]));
        await db.delete(users).where(inArray(users.id, [clientId, agentId, outsiderId]));
      } catch {
        // Best-effort cleanup; leftovers are harmless unique-phone rows.
      }
    }
  }

  console.log("\n===================================================");
  console.log(`📊 ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Ticket suite crashed:", err);
  process.exit(1);
});
