// ─── KARIXO DISPUTE & HARDENING REGRESSION SUITE (Final Pass) ───────────────
// Locks in the final-pass fixes so they cannot silently regress:
//
//   1. A dispute ticket (category=dispute + relatedRequestId) promotes into
//      the `disputes` table — the escrow safety valve (DISPUTE_HOLD) and the
//      admin arbitration decision workflow both depend on that row existing.
//   2. Only the request owner / selected specialist / staff may file.
//   3. A second filing while a case is open does not create a duplicate row.
//   4. Static contracts: offer verification gate, settlement txn = net,
//      staff dashboard auth-derived role + live KPIs, review derives the
//      specialist server-side, marketplace feed masks owner identity.
//
// Requires DATABASE_URL. Run: node --env-file=.env.local npx tsx src/tests/dispute-workflow.test.ts

import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  sessions,
  clientProfiles,
  specialistProfiles,
  requests,
  disputes,
  escrows,
  transactions,
  tickets,
  specialistServices,
  specialistServiceQualifications,
} from "@/db/schema";
import { createSession, SESSION_COOKIE } from "@/app/api/_lib/session-manager";
import { POST as createTicket } from "@/app/api/tickets/route";
import { POST as requestEscrowRelease } from "@/app/api/specialists/me/escrow-release/route";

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
  return `0938${String(h).padStart(7, "0")}`;
}

function fixtureRequest(token: string | null, body: unknown): NextRequest {
  const req = new NextRequest("http://localhost/api/tickets", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (token) req.cookies.set(SESSION_COOKIE, token);
  return req;
}

const STAMP = Date.now();
const clientId = `usr_disp_client_${STAMP}`;
const specialistUserId = `usr_disp_spec_${STAMP}`;
const specialistProfileId = `spc_disp_${STAMP}`;
const outsiderId = `usr_disp_out_${STAMP}`;
const requestId = `req_disp_${STAMP}`;

async function main() {
  console.log("\n⚖️ Karixo Dispute & Hardening Regression Tests");
  console.log("===================================================");

  // ── 1. Static contract guards ──────────────────────────────────────────
  const ticketsSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "tickets", "route.ts"),
    "utf8"
  );
  check(
    "tickets route promotes dispute tickets into the disputes table",
    ticketsSrc.includes(".insert(disputes)") && ticketsSrc.includes('category === "dispute"')
  );
  check(
    "tickets route enforces linked-request membership for any category",
    /if \(draft\.relatedRequestId\) \{\s*const permission = await canLinkRequest\(/.test(ticketsSrc)
  );

  const offersSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "offers", "route.ts"),
    "utf8"
  );
  // F-1 remediation: the inline identity gate is gone — `requireCapability`
  // is the central gate and the resolver's step 6 covers identity. The
  // VERIFICATION_REQUIRED code is no longer returned from this route (it now
  // returns the structured 403 from the gate). What must still hold is that
  // the route refuses an unverified caller: it cannot be entered without
  // clearing the central gate, which folds identity + role + eligibility.
  check(
    "offer creation is gated by the central capability engine on the `offers` capability",
    /requireCapability\(\s*auth\.callerUser,\s*["']offers["']\s*\)/.test(offersSrc) &&
      /if\s*\(\s*!capGate\.ok\s*\)\s*return\s+capGate\.res\s*;/.test(offersSrc) &&
      // The legacy inline `isIdentityApproved` branch is gone (the gate covers
      // it), and the route still has the per-service check that the audit
      // also covers.
      !/isIdentityApproved\(/.test(offersSrc) &&
      offersSrc.includes("checkServiceEligibility")
  );

  const staffDashSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "staff", "dashboard", "route.ts"),
    "utf8"
  );
  check(
    "staff dashboard derives role from auth, never the query string",
    !staffDashSrc.includes('searchParams.get("role")') &&
      staffDashSrc.includes("auth.ctx.user.role")
  );
  check(
    "staff dashboard KPIs are live aggregates (no static placeholder strings)",
    !/value: "(۶|۲۴|۴|۳|۹|۸|۱۴|۵|۷|۲|۱۱|۲۳|۱,۲۵۰|۴۵۰M)"/.test(staffDashSrc)
  );

  const escrowProcessSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "finance", "escrows", "[id]", "process", "route.ts"),
    "utf8"
  );
  check(
    "escrow settlement transaction records the NET amount (money actually moved)",
    /amount: escrow\.settlementAmount/.test(escrowProcessSrc)
  );

  const reviewsSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "reviews", "route.ts"),
    "utf8"
  );
  check(
    "review specialist is derived server-side (no client-supplied id comparison)",
    !/body\.specialistId !==/.test(reviewsSrc) &&
      reviewsSrc.includes("request.selectedSpecialistId")
  );

  const sliceSrc = readFileSync(
    join(process.cwd(), "src", "app", "api", "_lib", "slice.ts"),
    "utf8"
  );
  check(
    "marketplace feed masks owner identity/address (revealIdentity pass)",
    sliceSrc.includes("revealIdentity") && sliceSrc.includes("isMarketplaceBrowser")
  );

  // Reconciliation Check 4 must match a settled escrow against its settlement
  // TRANSACTION (escrow → wallet). Joining against `settlements` (bank
  // payouts, created only at withdrawal time) flags every legitimate escrow
  // settlement as missing_ledger.
  const reconSrc = readFileSync(
    join(process.cwd(), "src", "services", "finance", "reconciliation-service.ts"),
    "utf8"
  );
  check(
    "reconciliation: settled escrows match against settlement transactions, not payouts",
    reconSrc.includes('eq(transactions.type, "settlement")') &&
      reconSrc.includes('eq(transactions.status, "settled")') &&
      !/leftJoin\(settlements, eq\(settlements\.transactionId/.test(reconSrc)
  );

  // ── 2. Live DB integration: dispute promotion + safety valve ────────────
  try {
    await db.insert(users).values([
      {
        id: clientId,
        phone: phoneFromId(clientId),
        firstName: "داوری",
        lastName: "تست",
        role: "client",
      },
      {
        id: specialistUserId,
        phone: phoneFromId(specialistUserId),
        firstName: "متخصص",
        lastName: "تست",
        role: "specialist",
      },
      {
        id: outsiderId,
        phone: phoneFromId(outsiderId),
        firstName: "خارجی",
        lastName: "تست",
        role: "client",
      },
    ]);
    await db.insert(clientProfiles).values({ id: `cli_${clientId}`, userId: clientId });
    await db.insert(specialistProfiles).values({
      id: specialistProfileId,
      userId: specialistUserId,
      verificationStatus: "verified",
      verificationLevel: "PROFESSIONALLY_VERIFIED",
    });
    // The escrow-release route is gated by the `jobs` capability (Phase 2, F-13):
    // identity + an APPROVED qualification for a claimed service. This test is
    // about DISPUTE_HOLD, so the fixture must be a specialist genuinely entitled
    // to request settlement — otherwise the capability gate answers 403 first
    // and the dispute hold is never exercised.
    //
    // Gating the specialist's REQUEST cannot strand customer funds: the escrow
    // state machine only lets `request_release` move to `release_requested`, and
    // the actual `release` is staff-only (financial_manager / admin /
    // super_admin), so settlement always has a second path.
    await db.insert(specialistServices).values({
      specialistId: specialistProfileId,
      serviceId: "svc_ac_repair",
      isActive: true,
    });
    await db.insert(specialistServiceQualifications).values({
      specialistId: specialistProfileId,
      serviceId: "svc_ac_repair",
      status: "approved",
      path: "documented",
    });
    await db.insert(requests).values({
      id: requestId,
      clientId: `cli_${clientId}`,
      userId: clientId,
      title: "درخواست تست داوری",
      description: "شرح درخواست برای تست جریان اختلاف",
      categoryId: "facilities",
      serviceId: "svc_ac_repair",
      provinceId: "tehran",
      cityId: "tehran-city-0",
      budgetMin: "100000",
      budgetMax: "500000",
      status: "customer_confirmed",
      selectedSpecialistId: specialistProfileId,
    });
    // A paid payment transaction + a held escrow so the release gate has
    // something to check against.
    const [paidTxn] = await db
      .insert(transactions)
      .values({
        userId: clientId,
        requestId,
        amount: "500000.00",
        commissionAmount: "40000.00",
        settlementAmount: "460000.00",
        type: "payment",
        status: "paid",
      })
      .returning({ id: transactions.id });
    await db.insert(escrows).values({
      id: randomUUID(),
      transactionId: paidTxn.id,
      requestId,
      clientId: `cli_${clientId}`,
      specialistId: specialistProfileId,
      amount: "500000.00",
      commissionRate: "8",
      commissionAmount: "40000.00",
      settlementAmount: "460000.00",
      status: "service_completed",
    });

    const clientSession = await createSession({ userId: clientId, ip: "1.1.1.1", userAgent: "test" });
    const specialistSession = await createSession({ userId: specialistUserId, ip: "2.2.2.2", userAgent: "test" });
    const outsiderSession = await createSession({ userId: outsiderId, ip: "3.3.3.3", userAgent: "test" });

    // Owner files a dispute → disputes row must exist (opened).
    const res = await createTicket(
      fixtureRequest(clientSession.token, {
        subject: `ثبت اختلاف رسمی در سفارش: ${requestId}`,
        description: "دلیل: عدم رضایت از کیفیت خدمات ارائه شده در این سفارش",
        category: "dispute",
        relatedRequestId: requestId,
        priority: "urgent",
      })
    );
    const body = await res.json();
    const disputeId = body.data?.disputeId;
    const [disputeRow] = await db
      .select()
      .from(disputes)
      .where(eq(disputes.requestId, requestId))
      .limit(1);
    check(
      "filing a dispute ticket creates an arbitration case",
      res.status === 201 && !!disputeId && disputeRow?.status === "opened",
      { status: res.status, body }
    );

    // Escrow release must now be BLOCKED while the dispute is open.
    const releaseRes = await requestEscrowRelease(
      fixtureRequest(specialistSession.token, { requestId })
    );
    const releaseBody = await releaseRes.json();
    check(
      "escrow release is held while a dispute is open (DISPUTE_HOLD)",
      releaseRes.status === 409 && releaseBody.error === "DISPUTE_HOLD",
      { status: releaseRes.status, body: releaseBody }
    );
    const [escrowAfter] = await db
      .select({ status: escrows.status })
      .from(escrows)
      .where(eq(escrows.requestId, requestId))
      .limit(1);
    check(
      "escrow stays service_completed during the dispute",
      escrowAfter?.status === "service_completed"
    );

    // Second filing → no duplicate case row.
    const second = await createTicket(
      fixtureRequest(clientSession.token, {
        subject: `پیگیری پرونده: ${requestId}`,
        description: "دلیل: پیگیری مجدد وضعیت پرونده قبلی در این سفارش",
        category: "dispute",
        relatedRequestId: requestId,
        priority: "urgent",
      })
    );
    const secondBody = await second.json();
    check("a second filing creates a ticket without claiming a new case", second.status === 201 &&
      typeof secondBody.data?.id === "string" && secondBody.data.disputeId === null, { status: second.status });
    const [disputeCount] = await db
      .select({ n: db.$count(disputes, eq(disputes.requestId, requestId)) })
      .from(disputes)
      .where(eq(disputes.requestId, requestId));
    const n = Number(disputeCount?.n ?? 0);
    check("a second filing does not duplicate the open case", n === 1, { n });

    // Outsider (unrelated client) cannot file on someone else's request.
    const outsiderRes = await createTicket(
      fixtureRequest(outsiderSession.token, {
        subject: `اختلاف غیرمجاز ${requestId}`,
        description: "تلاش برای ثبت اختلاف روی سفارش شخص دیگر",
        category: "dispute",
        relatedRequestId: requestId,
        priority: "urgent",
      })
    );
    check(
      "unrelated user cannot file a dispute on another's request",
      outsiderRes.status === 403,
      { status: outsiderRes.status }
    );

    const unauthorizedLink = await createTicket(fixtureRequest(outsiderSession.token, {
      subject: "پیوند غیرمجاز سفارش", description: "پیوند سفارش کاربر دیگر به تیکت پشتیبانی",
      category: "other", relatedRequestId: requestId,
    }));
    check("a non-dispute ticket cannot link another user's request either", unauthorizedLink.status === 403);

    // Cleanup (FK order: children first).
    await db.delete(disputes).where(eq(disputes.requestId, requestId));
    await db.delete(escrows).where(eq(escrows.requestId, requestId));
    await db.delete(tickets).where(eq(tickets.relatedRequestId, requestId));
    await db.delete(transactions).where(eq(transactions.requestId, requestId));
    await db.delete(requests).where(eq(requests.id, requestId));
    await db.delete(sessions).where(eq(sessions.userId, clientId));
    await db.delete(sessions).where(eq(sessions.userId, specialistUserId));
    await db.delete(sessions).where(eq(sessions.userId, outsiderId));
    await db.delete(specialistProfiles).where(eq(specialistProfiles.id, specialistProfileId));
    await db.delete(clientProfiles).where(eq(clientProfiles.userId, clientId));
    await db.delete(users).where(eq(users.id, clientId));
    await db.delete(users).where(eq(users.id, specialistUserId));
    await db.delete(users).where(eq(users.id, outsiderId));
  } catch (err) {
    check("DB integration section ran without throwing", false, (err as any).cause?.message ?? (err as Error).message);
  }

  console.log("=".repeat(50));
  console.log(`📊 نتایج: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
