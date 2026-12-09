// ─── KARIXO CAPABILITY PRESENTATION RENDER SUITE ────────────────────────────
// Suite 44 asserts the STRUCTURE of the central dashboard (one engine, three
// render modes, no duplicated verification logic). This suite asserts the
// RESULT: it feeds real resolver output through the real serializer into the
// real components, renders them with react-dom/server, and checks the DOM.
//
// Why a render suite and not more source greps:
//   A source assertion like `html.includes(data-capability="payout")` looks
//   rigorous but passes VACUOUSLY if the component stops emitting the attribute
//   at all — the "hidden renders nothing" check and the "locked renders
//         visibly" check would both go green on a component that renders nothing.
//   Only rendering catches that. This suite renders five distinct specialist
//   states and asserts, per capability, that the DOM agrees with the resolver.
//
// The chain exercised end to end, with no database and no HTTP:
//   CapabilityContext → resolveCapabilities() → publicCapability() →
//   CapabilityDashboard / CapabilityGate / LockedCapability → DOM
//
// §I.3 invariants this locks in:
//   1. enabled → the module body renders, never a skeleton, never a lock panel
//   2. locked  → the module renders VISIBLE with reason + every prerequisite +
//                a next-action deep link, and the body is genuinely INERT
//   3. hidden  → NO element at all (absence of the attribute IS the contract)
//   4. no locked module ever links to /login (a ladder, never a dead-end)
//   5. the payload carries no PII, so rendering it cannot leak any
//
// Deterministic: contexts are synthetic, so this runs identically anywhere.

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "@/core/hooks/queries/keys";
import {
  resolveCapabilities,
  type CapabilityContext,
} from "@/core/specialist/capabilities/resolveCapabilities";
import { publicCapability } from "@/app/api/_lib/capability";
import { CAPABILITY_KEYS } from "@/core/specialist/capabilities/registry";
import { CapabilityDashboard } from "@/components/specialist/capability/CapabilityDashboard";
import {
  CAPABILITY_MODULES,
  moduleCapabilityKeys,
} from "@/components/specialist/capability/modules";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import { serviceIdFromSlug } from "@/db/taxonomy";
import { getServiceRiskProfile } from "@/db/service-risk";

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

// ─── Fixtures ───────────────────────────────────────────────────────────────
// Slugs, not literals: `serviceIdFromSlug` is the same mapping the rest of the
// platform uses, so a taxonomy rename fails here loudly instead of silently
// resolving to "no such service" (which would look like a resolver bug).
const APPOINTMENT_ID = serviceIdFromSlug("ac-repair");
const PROJECT_ID = serviceIdFromSlug("demolition");

const ALL_DOCS_APPROVED = Object.fromEntries(
  [...IDENTITY_REQUIRED_DOCUMENT_TYPES, "license", "certificate"].map((t) => [t, "approved"])
);

/** A specialist who has cleared every gate and does project work. */
function fullCtx(overrides: Partial<CapabilityContext> = {}): CapabilityContext {
  return {
    role: "specialist",
    accountBlocked: false,
    identityApproved: true,
    permissionLevel: "trusted",
    trustScore: 90,
    profileCompletion: 100,
    noShowCount: 0,
    documentsByType: { ...ALL_DOCS_APPROVED },
    history: { workHistoryYears: 5, referencesCount: 3, completedOrders: 20 },
    profileFields: {
      avatar: true, bio: true, skills: true, portfolio: true, pricing: true, workHours: true,
    },
    claimedServiceIds: [APPOINTMENT_ID, PROJECT_ID],
    // The production context builder always carries the DB-resolved risk map.
    riskByServiceId: {
      [APPOINTMENT_ID]: getServiceRiskProfile("ac-repair")!,
      [PROJECT_ID]: getServiceRiskProfile("demolition")!,
    },
    qualificationsByService: {
      [APPOINTMENT_ID]: { status: "approved", path: "documented" },
      [PROJECT_ID]: { status: "approved", path: "documented" },
    },
    serviceCategoriesByService: {
      [APPOINTMENT_ID]: "appointment",
      [PROJECT_ID]: "project",
    },
    approvedBankCards: 1,
    bookingDisabledBySystem: false,
    flags: {},
    ...overrides,
  };
}

/** A brand-new specialist: registered, nothing approved, nothing claimed. */
function newCtx(overrides: Partial<CapabilityContext> = {}): CapabilityContext {
  return fullCtx({
    identityApproved: false,
    permissionLevel: "new",
    trustScore: 0,
    profileCompletion: 0,
    documentsByType: {},
    history: { workHistoryYears: 0, referencesCount: 0, completedOrders: 0 },
    profileFields: {
      avatar: false, bio: false, skills: false, portfolio: false, pricing: false, workHours: false,
    },
    claimedServiceIds: [],
    qualificationsByService: {},
    serviceCategoriesByService: {},
    approvedBankCards: 0,
    ...overrides,
  });
}

/** Capabilities that intentionally have NO dashboard card (rendered elsewhere). */
const CARDLESS = new Set(["profile", "notifications", "support"]);

interface Rendered {
  html: string;
  caps: Record<string, ReturnType<typeof publicCapability>>;
  payload: ReturnType<typeof buildPayload>;
}

/** Reproduces the API route's envelope using the route's own serializer. */
function buildPayload(ctx: CapabilityContext) {
  const resolved = resolveCapabilities(ctx);
  const enabled = resolved.filter((c) => c.status === "enabled").length;
  const locked = resolved.filter((c) => c.status === "locked").length;
  const hidden = resolved.filter((c) => c.status === "hidden").length;
  return {
    capabilities: resolved.map(publicCapability),
    nextAction:
      resolved
        .filter((c) => c.status === "locked" && c.nextAction)
        .sort((a, b) => b.progress.percent - a.progress.percent)
        .map((c) => ({
          capabilityKey: c.key,
          capabilityLabelFa: c.labelFa,
          code: c.code,
          reasonFa: c.reasonFa,
          actionLabelFa: c.nextAction!.labelFa,
          href: c.nextAction!.href,
        }))[0] ?? null,
    summary: { total: resolved.length, registered: CAPABILITY_KEYS.length, enabled, locked, hidden },
    standing: {
      identityApproved: ctx.identityApproved,
      permissionLevel: ctx.permissionLevel,
      trustScore: Math.round(ctx.trustScore),
      profileCompletion: Math.round(ctx.profileCompletion),
      claimedServices: ctx.claimedServiceIds.length,
      approvedBankCards: ctx.approvedBankCards,
    },
    presentation: { "feature.central_dashboard": true },
  };
}

/** Renders the real dashboard against a real payload. */
function render(ctx: CapabilityContext): Rendered {
  const payload = buildPayload(ctx);
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.specialistCapabilities.all, payload);
  // Per-service booking configs, derived from the SAME context the resolver read:
  // serviceCategory comes from ctx.serviceCategoriesByService, so the workflow
  // panel and the `service_workflow` capability can never disagree in a fixture.
  qc.setQueryData(queryKeys.specialistServiceConfigs.all, {
    configs: ctx.claimedServiceIds.map((id, i) => ({
      id: `cfg_${id}`,
      serviceId: id,
      serviceName: `خدمت ${id}`,
      serviceSlug: id.replace(/^svc_/, ""),
      categoryId: "cat_test",
      categoryName: "دسته تست",
      serviceCategory: ctx.serviceCategoriesByService[id] ?? "appointment",
      serviceCategoryLabelFa: "برچسب",
      bookingType: "approval_required",
      bookingMode: "approval_required",
      deliveryModes: ["on_site"],
      requiresVisit: true,
      requiresScheduling: false,
      acceptsUrgent: false,
      serviceArea: { cityIds: ["tehran-city-0"], radiusKm: 20, allowsOutsideArea: false },
      // Half the services priced, half left on the catalog floor, so the panel's
      // two price branches are both exercised.
      durationMinutes: 60 + i,
      customerPrerequisites: "",
      acceptsMilestoneWork: i % 2 === 0,
      isActive: true,
      priceOverride: i % 2 === 0 ? 450000 + i : null,
      isHybrid: false,
      locationRequired: true,
    })),
    offered: [],
    catalog: [],
    platformPayment: { paymentMode: "escrow", contactUnlockRule: "after_booking", note: "" },
    specialistFallback: { cityId: "tehran-city-0", maxTravelDistance: 30 },
  });
  qc.setQueryData(queryKeys.specialistOnboarding.all, {
    step: ctx.identityApproved && ctx.claimedServiceIds.length > 0 ? "complete" : "identity",
    completedSteps: ctx.identityApproved ? ["identity"] : [],
    serviceSelectedAt: null,
    dismissedAt: null,
    inferred: false,
  });
  qc.setQueryData(queryKeys.specialistSummary.all, {
    totalEarnings: "1250000", pendingEarnings: "0", completedProjects: 12,
    activeProjects: 2, rating: 4.8, reviewCount: 30, responseRate: 98,
  });
  qc.setQueryData(queryKeys.specialistQualifications.all, null);

  const html = renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(CapabilityDashboard)
    )
  );
  return {
    html,
    caps: Object.fromEntries(payload.capabilities.map((c) => [c.key, c])),
    payload,
  };
}

const attr = (key: string, status: string) =>
  `data-capability="${key}" data-capability-status="${status}"`;

/** Asserts the three render modes agree with the resolver, per capability. */
function checkRenderModes(label: string, r: Rendered) {
  const withCards = r.payload.capabilities.filter((c) => !CARDLESS.has(c.key));

  for (const c of withCards) {
    if (c.status === "hidden") {
      // Absence IS the contract — no element, no link, no trace.
      check(`${label}: hidden "${c.key}" (${c.code}) renders NO element`,
        !r.html.includes(`data-capability="${c.key}"`));
      continue;
    }
    check(`${label}: ${c.status} "${c.key}" renders with its status attribute`,
      r.html.includes(attr(c.key, c.status)),
      `expected ${attr(c.key, c.status)}`);

    if (c.status === "locked") {
      check(`${label}: locked "${c.key}" carries its code`,
        r.html.includes(`data-capability-code="${c.code}"`), c.code);
      check(`${label}: locked "${c.key}" explains WHY (Persian reason rendered)`,
        r.html.includes(c.reasonFa), c.reasonFa);
      check(`${label}: locked "${c.key}" offers the next action → ${c.nextAction?.href}`,
        typeof c.nextAction?.href === "string" && c.nextAction.href.startsWith("/") &&
        r.html.includes(c.nextAction.href));
      const shown = c.prerequisites.filter((p) => r.html.includes(p.labelFa)).length;
      check(`${label}: locked "${c.key}" lists ALL ${c.prerequisites.length} prerequisites`,
        c.prerequisites.length > 0 && shown === c.prerequisites.length,
        c.prerequisites.map((p) => `${p.labelFa}:${p.done}`));
      // A dead-end is the failure mode this whole workstream exists to prevent.
      check(`${label}: locked "${c.key}" never dead-ends on the login page`,
        !r.html.includes('href="/login"'));
    }
  }

  // Capabilities without a card must still be RESOLVED — they are enforced
  // server-side even though the dashboard renders them elsewhere.
  for (const key of CARDLESS) {
    check(`${label}: "${key}" is resolved but intentionally has no dashboard card`,
      r.caps[key] !== undefined && !r.html.includes(`data-capability="${key}"`),
      r.caps[key]?.status);
  }

  // Nothing may fall back to the loading skeleton: every query this render needs
  // was prefilled, so a skeleton means a query-key mismatch — i.e. the dashboard
  // silently rendering an empty page in production.
  //
  // The marker is the class `Skeleton` actually emits (`className={"skeleton …"}`
  // in components/ui/Skeleton.tsx), NOT `animate-pulse`, which no skeleton in this
  // codebase uses. Asserting an absent class name is how a check like this goes
  // vacuously green.
  check(`${label}: no module fell back to the loading skeleton (query keys match)`,
    !/class="skeleton/.test(r.html) && !/animate-pulse/.test(r.html),
    "skeleton leaked into a resolved render");
}

console.log("\n══════ 45. CAPABILITY PRESENTATION RENDER ══════\n");
console.log(`   fixtures: appointment=${APPOINTMENT_ID} project=${PROJECT_ID}`);

// ═══ 1. Brand-new specialist: the ladder, not a wall ════════════════════════

{
  const r = render(newCtx());
  const enabled = r.payload.capabilities.filter((c) => c.status === "enabled");
  const locked = r.payload.capabilities.filter((c) => c.status === "locked");

  check("1a. a brand-new specialist gets 11 baseline capabilities enabled",
    enabled.length === 11, enabled.map((c) => c.key));
  check("1b. and still has locked modules to climb toward",
    locked.length > 0, locked.length);
  check("1c. the engine rendered substantial DOM", r.html.length > 4000, r.html.length);

  checkRenderModes("1.new", r);

  // Identity is the FIRST rung, so its lock must point at verification and name
  // the exact documents missing — that is the conversion mechanism.
  const offers = r.caps["offers"];
  check("1d. offers is locked on VERIFICATION_REQUIRED for a new specialist",
    offers.status === "locked" && offers.code === "VERIFICATION_REQUIRED", offers.code);
  check("1e. its prerequisites name the identity documents specifically",
    offers.prerequisites.some((p) => p.key === "doc:national_card" && p.done === false) &&
    offers.prerequisites.some((p) => p.key === "doc:selfie" && p.done === false),
    offers.prerequisites.map((p) => `${p.key}:${p.done}`));
  check("1f. its next action deep-links into verification",
    offers.nextAction?.href === "/specialist/verification", offers.nextAction);

  // service_workflow does not apply to someone with no services at all.
  check("1g. service_workflow is hidden NOT_APPLICABLE with no services claimed",
    r.caps["service_workflow"].status === "hidden" &&
    r.caps["service_workflow"].code === "NOT_APPLICABLE", r.caps["service_workflow"]);

  check("1h. exactly ONE next action is surfaced across all locks",
    r.payload.nextAction !== null && typeof r.payload.nextAction.href === "string" &&
    r.html.includes(r.payload.nextAction.href), r.payload.nextAction);
  check("1i. the standing rail shows the live enabled/total tally",
    r.html.includes(`${r.payload.summary.enabled}`) && r.html.includes(`${r.payload.summary.total}`),
    r.payload.summary);
}

// ═══ 2. Identity approved, appointment-only services ════════════════════════

{
  const r = render(fullCtx({
    claimedServiceIds: [APPOINTMENT_ID],
    qualificationsByService: { [APPOINTMENT_ID]: { status: "approved", path: "documented" } },
    serviceCategoriesByService: { [APPOINTMENT_ID]: "appointment" },
  }));

  checkRenderModes("2.appointment", r);

  // §G.2 row 20: a project milestone module must NOT appear for appointment-only
  // work — and the endpoint behind it still refuses direct hits (suite 43 §4).
  check("2a. service_workflow stays hidden for an appointment-only specialist",
    r.caps["service_workflow"].status === "hidden" &&
    r.caps["service_workflow"].code === "NOT_APPLICABLE", r.caps["service_workflow"]);
  check("2b. identity-gated modules are unlocked once identity is approved",
    r.caps["offers"].status === "enabled" && r.caps["jobs"].status === "enabled",
    { offers: r.caps["offers"].code, jobs: r.caps["jobs"].code });
  check("2c. clearing identity unlocks strictly MORE than the new specialist",
    r.payload.summary.enabled > buildPayload(newCtx()).summary.enabled,
    r.payload.summary.enabled);
}

// ═══ 3. Project-workflow specialist: the workflow module appears ════════════

{
  const r = render(fullCtx());
  checkRenderModes("3.project", r);

  check("3a. service_workflow becomes enabled once a project service is claimed",
    r.caps["service_workflow"].status === "enabled", r.caps["service_workflow"]);
  check("3b. and it renders as a real card, not a hidden module",
    r.html.includes(attr("service_workflow", "enabled")));

  // Fully cleared: nothing left to convert.
  check("3c. a fully-cleared specialist has no locked modules left",
    r.payload.summary.locked === 0 && r.payload.nextAction === null,
    { locked: r.payload.summary.locked, next: r.payload.nextAction });
  check("3d. every capability is either enabled or hidden-not-applicable",
    r.payload.capabilities.every((c) => c.status === "enabled" || c.status === "hidden"),
    r.payload.capabilities.filter((c) => c.status === "locked").map((c) => `${c.key}:${c.code}`));
}

// ═══ 4. Hostile states render safely, never optimistically ══════════════════

{
  // A suspended/deleted account must not see an enabled action surface. The
  // resolver reports ACCOUNT_BLOCKED; the DOM must agree.
  const blocked = render(fullCtx({ accountBlocked: true }));
  check("4a. a blocked account renders ACCOUNT_BLOCKED locks, not enabled modules",
    blocked.payload.capabilities.filter((c) => c.code === "ACCOUNT_BLOCKED").length > 0 &&
    !blocked.html.includes(attr("payout", "enabled")),
    blocked.payload.capabilities.filter((c) => c.code === "ACCOUNT_BLOCKED").map((c) => c.key));
  check("4b. a blocked account's locks still explain themselves",
    blocked.payload.capabilities
      .filter((c) => c.status === "locked")
      .every((c) => c.reasonFa.length > 0 && blocked.html.includes(c.reasonFa)));

  // A client role gets EVERYTHING hidden — and the page must not render a
  // specialist workspace from stale client state (§I.3.1).
  const asClient = render(fullCtx({ role: "client" } as Partial<CapabilityContext>));
  check("4c. a non-specialist role resolves every capability hidden",
    asClient.payload.capabilities.every((c) => c.status === "hidden") &&
    asClient.payload.summary.enabled === 0, asClient.payload.summary);
  check("4d. and the DOM renders no gated module at all for that role",
    !CAPABILITY_MODULES.some((m) => asClient.html.includes(`data-capability="${m.key}"`)),
    [...moduleCapabilityKeys()].filter((k) => asClient.html.includes(`data-capability="${k}"`)));

  // A payout lock without an approved bank card must route to the card page,
  // never to a generic error — that is the difference between a ladder and a wall.
  const noCard = render(fullCtx({ approvedBankCards: 0 }));
  check("4e. payout without an approved card locks on BANK_CARD_REQUIRED",
    noCard.caps["payout"].status === "locked" &&
    noCard.caps["payout"].code === "BANK_CARD_REQUIRED", noCard.caps["payout"].code);
  check("4f. and deep-links to the bank-cards page",
    noCard.caps["payout"].nextAction?.href === "/specialist/bank-cards",
    noCard.caps["payout"].nextAction);
  check("4g. that link is actually present in the rendered DOM",
    noCard.html.includes("/specialist/bank-cards"));

  // System-level booking disable must show, not silently vanish.
  const disabled = render(fullCtx({ bookingDisabledBySystem: true }));
  check("4h. a system booking disable surfaces BOOKING_DISABLED_BY_SYSTEM",
    disabled.caps["booking"].status === "locked" &&
    disabled.caps["booking"].code === "BOOKING_DISABLED_BY_SYSTEM", disabled.caps["booking"].code);
}

// ═══ 5. The inert fix, and no PII in rendered output ════════════════════════

{
  const r = render(newCtx());

  // `inert=""` is DROPPED by React (empty string on a boolean attribute is
  // treated as false, with a console warning). That left blurred locked bodies
  // focusable: a keyboard user could tab into an action the server was about to
  // refuse. React 19 types `inert` as boolean, so it must be passed as one.
  const lockedCount = r.payload.capabilities.filter(
    (c) => c.status === "locked" && !CARDLESS.has(c.key)
  ).length;
  const inertCount = (r.html.match(/inert=""/g) ?? []).length;
  check("5a. every locked body is genuinely inert (one per locked module)",
    lockedCount > 0 && inertCount === lockedCount, { lockedCount, inertCount });
  check("5b. every locked body is also aria-hidden and blurred",
    (r.html.match(/aria-hidden="true"/g) ?? []).length >= lockedCount &&
    r.html.includes("blur-") && r.html.includes("pointer-events-none"));

  // The payload is the only thing between the server and the DOM, so a leak here
  // is a leak on the page. publicCapability must keep stripping it.
  const blob = JSON.stringify(r.payload).toLowerCase();
  check("5c. the rendered payload carries no PII or credential material",
    !["fileurl", "documenturl", "maskedpan", "panhash", "iban", "nationalid", "password"]
      .some((k) => blob.includes(k)),
    ["fileurl", "documenturl", "maskedpan", "panhash", "iban", "nationalid", "password"]
      .filter((k) => blob.includes(k)));

  // Every rendered href must be an internal, absolute-path link: a lock panel
  // that points off-site or to a relative URL is a broken rung on the ladder.
  const hrefs = [...r.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const external = hrefs.filter((h) => !h.startsWith("/") && !h.startsWith("#"));
  check("5d. every link in the rendered dashboard is an internal path",
    hrefs.length > 0 && external.length === 0, external.slice(0, 5));

  // And each module's own next-action href must have survived into the DOM.
  const missingActions = r.payload.capabilities
    .filter((c) => c.status === "locked" && !CARDLESS.has(c.key))
    .filter((c) => !r.html.includes(c.nextAction!.href))
    .map((c) => `${c.key}→${c.nextAction!.href}`);
  check("5e. every locked module's next-action link reaches the DOM",
    missingActions.length === 0, missingActions);
}

console.log(`\n── 45. CAPABILITY PRESENTATION RENDER: ${passed} passed, ${failed} failed ──`);
if (failed > 0) {
  console.error("❌ PRESENTATION RENDER SUITE FAILED");
  process.exit(1);
}
console.log("✅ PRESENTATION RENDER SUITE PASSED");
process.exit(0);
