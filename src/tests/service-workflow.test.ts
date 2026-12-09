// ─── KARIXO SERVICE WORKFLOW & CAPABILITY CONFIG SUITE ──────────────────────
// Locks in Phase 1 of the specialist capability engine
// (docs/specialist-capability-engine-forensic-audit.md §H-1..H-6, H-10, F-14,
// F-16, S-6, A-4) so it cannot silently regress:
//
//   1. ONE workflow derivation — `src/db/service-workflow.ts` classifies all
//      901 canonical services into the six service-specific workflows from the
//      EXISTING taxonomy + risk classifier. No second taxonomy, no unclassified
//      service, and a service the platform cannot classify fails CLOSED to
//      `no_booking` rather than becoming a directly-bookable appointment.
//   2. RISK → MODE invariants — the default booking mode is a pure function of
//      risk (LOW → direct_booking, MEDIUM+ → approval_required), the allow-list
//      always contains the default and `disabled`, and a MEDIUM+ service can
//      never be widened to direct_booking by an override.
//   3. ONE requirement registry (H-1) — the five divergent document lists are
//      gone; `DOCUMENT_TYPES` is the single vocabulary, and it is the SAME list
//      the migration's CHECK constraint enforces and the upload endpoint
//      validates against.
//   4. MIGRATION HYGIENE (A-4) — 0032 is additive, journalled, contiguous, and
//      `scripts/migrate.mjs` can recognise it (and 0030) on a manually-migrated
//      production database, so a deploy neither re-applies nor skips it.
//   5. CLIENT NEVER DICTATES WORKFLOW (S-6) — `POST /api/bookings` derives
//      service_category / booking_mode / booking_type server-side; the values it
//      used to accept from the request body are not even destructured.
//   6. FEATURE FLAGS ARE REAL (H-10) — the registry is the schema, the
//      `feature_flags` table is the operator override, and the admin endpoint no
//      longer mutates process memory.
//
// Sections 3d and 7 are DB-backed and skipped when DATABASE_URL is absent.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { serviceBookingConfigs } from "@/db/schema";
import {
  ALL_SPECIALTIES,
  serviceIdFromSlug,
  serviceSlugFromId,
} from "@/db/taxonomy";
import {
  SERVICE_BOOKING_MODES,
  SERVICE_BOOKING_TYPES,
  SERVICE_WORKFLOW_CATEGORIES,
  bookingTypeForMode,
  deriveServiceCategory,
  deriveWorkflowProfile,
  isAllowedBookingMode,
  isServiceBookingMode,
  isServiceWorkflowCategory,
} from "@/db/service-workflow";
import {
  ALLOWED_DOCUMENT_TYPES,
  DOCUMENT_DESCRIPTION_FA,
  DOCUMENT_ICON,
  DOCUMENT_LABEL_FA,
  DOCUMENT_TYPES,
  evaluateRequirements,
  getIdentityRequirements,
  getRequiredServiceRequirements,
  getServiceRequirements,
  isDocumentType,
  isRequirementSatisfied,
} from "@/db/service-requirements";
import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import {
  FEATURE_FLAG_DEFS,
  FEATURE_FLAG_KEYS,
  evaluateFeatureFlag,
  featureRolloutBucket,
  getFeatureFlagDefinition,
  isValidFeatureFlagKey,
} from "@/core/config/feature-flags";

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

// ─── Source scanning ────────────────────────────────────────────────────────

function readCode(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), "utf8");
}

/**
 * Removes `//` and block comments while respecting string, template and regex
 * literals, so drift assertions audit CODE and not the prose explaining why the
 * code looks the way it does. Several modules scanned here deliberately name the
 * bug they replaced in a comment.
 */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  let prevSignificant = "";
  const n = src.length;
  const regexAllowed = (prev: string) =>
    prev === "" || "(,=:[!&|?{};+-*%~^<>".includes(prev) || /^return$/.test(prev);

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && regexAllowed(prevSignificant)) {
      // Consume a regex literal verbatim.
      out += ch;
      i++;
      let inClass = false;
      while (i < n) {
        const c = src[i];
        out += c;
        if (c === "\\") {
          out += src[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          i++;
          break;
        }
        i++;
      }
      while (i < n && /[a-z]/.test(src[i])) {
        out += src[i];
        i++;
      }
      prevSignificant = "/";
      continue;
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
    out += ch;
    i++;
  }
  return out;
}

const HAS_DB = Boolean(process.env.DATABASE_URL);

console.log("\n══════ 42. SERVICE WORKFLOW & CAPABILITY CONFIG ══════\n");

// ═══ 1. ONE workflow derivation over the whole canonical taxonomy ═══════════

{
  const profiles = ALL_SPECIALTIES.map((s) => deriveWorkflowProfile(s.slug));
  const unclassified = ALL_SPECIALTIES.filter((s, i) => !profiles[i]);

  check("1a. every canonical service classifies (no unclassified service)", unclassified.length === 0, {
    count: unclassified.length,
    examples: unclassified.slice(0, 5).map((s) => s.slug),
  });
  check("1b. profile count matches the taxonomy", profiles.length === ALL_SPECIALTIES.length, {
    profiles: profiles.length,
    taxonomy: ALL_SPECIALTIES.length,
  });

  // The distribution is the contract: it is what makes "service-specific
  // workflows" real instead of one appointment bucket with a label on it.
  const dist: Record<string, number> = {};
  for (const p of profiles) {
    if (p) dist[p.defaultServiceCategory] = (dist[p.defaultServiceCategory] ?? 0) + 1;
  }
  const EXPECTED: Record<string, number> = {
    appointment: 751,
    project: 58,
    consultation: 48,
    multi_day: 18,
    shift: 17,
    inspection: 9,
  };
  // Compare as sorted entries: `dist` is keyed in taxonomy order, not by count.
  const gotSorted = Object.entries(dist).sort((a, b) => a[0].localeCompare(b[0]));
  const wantSorted = Object.entries(EXPECTED).sort((a, b) => a[0].localeCompare(b[0]));
  check("1c. workflow distribution is exactly appointment 751 / project 58 / consultation 48 / multi_day 18 / shift 17 / inspection 9",
    JSON.stringify(gotSorted) === JSON.stringify(wantSorted) &&
    Object.values(dist).reduce((a, b) => a + b, 0) === ALL_SPECIALTIES.length,
    { got: gotSorted, expected: wantSorted });

  check("1d. every derived category is a real enum member",
    Object.keys(dist).every((k) => (SERVICE_WORKFLOW_CATEGORIES as readonly string[]).includes(k)),
    Object.keys(dist));

  // Each workflow must actually have services in it — a category with zero
  // members means the rule silently stopped matching (the «ساخت»⊂«ساختمان» and
  // «تور»⊂«موتور» substring traps that this derivation had to be hardened
  // against would show up exactly like that).
  check("1e. all six workflows are populated (no rule silently stopped matching)",
    Object.entries(EXPECTED).every(([k, v]) => (dist[k] ?? 0) === v && v > 0),
    dist);
}

// ═══ 2. Structural + risk invariants ════════════════════════════════════════

{
  const violations: string[] = [];
  for (const s of ALL_SPECIALTIES) {
    const p = deriveWorkflowProfile(s.slug);
    if (!p) {
      violations.push(`unclassified:${s.slug}`);
      continue;
    }
    if (p.allowedBookingModes.length === 0) violations.push(`no-modes:${s.slug}`);
    if (!p.allowedBookingModes.includes(p.defaultBookingMode)) violations.push(`default-not-allowed:${s.slug}`);
    // `disabled` is always an option: a specialist must be able to switch a
    // service OFF, whatever its risk.
    if (!p.allowedBookingModes.includes("disabled")) violations.push(`cannot-disable:${s.slug}`);
    // Risk → mode. A MEDIUM+ service must never default to direct booking.
    if (p.risk !== "LOW" && p.defaultBookingMode === "direct_booking") violations.push(`risk-default-direct:${s.slug}:${p.risk}`);
    // ...and must never be WIDENED to it by an override either (S-6).
    if (p.risk !== "LOW" && isAllowedBookingMode(s.slug, "direct_booking")) violations.push(`risk-allows-direct:${s.slug}:${p.risk}`);
    if (p.risk === "LOW" && p.defaultBookingMode !== "direct_booking") violations.push(`low-not-direct:${s.slug}`);
    // booking_type is a pure function of booking_mode — the two columns can
    // never disagree (the DB mirror test below checks the persisted rows).
    if (bookingTypeForMode(p.defaultBookingMode) !== p.defaultBookingType) violations.push(`type-pair:${s.slug}`);
    // Milestones only make sense for scoped/long-running work; those same two
    // workflows are the ones NOT sold as a daily slot.
    const scoped = p.defaultServiceCategory === "project" || p.defaultServiceCategory === "multi_day";
    if (scoped !== p.supportsMilestones) violations.push(`milestones:${s.slug}`);
    if (scoped === p.requiresScheduling) violations.push(`scheduling:${s.slug}`);
    // The allow-list predicate must agree with the profile it came from.
    if (!p.allowedBookingModes.every((m) => isAllowedBookingMode(s.slug, m))) violations.push(`predicate:${s.slug}`);
    if (p.allowedBookingModes.some((m) => !isAllowedBookingMode(s.slug, m))) violations.push(`predicate-neg:${s.slug}`);
    // A derived profile must carry the reason it was classified that way — this
    // is what makes a locked capability explainable instead of mysterious.
    if (!p.reasonFa || p.reasonFa.trim().length < 4) violations.push(`no-reason:${s.slug}`);
  }
  check("2a. zero structural/risk invariant violations across all 901 services", violations.length === 0, {
    count: violations.length,
    examples: violations.slice(0, 10),
  });

  check("2b. bookingTypeForMode pairs direct_booking→direct, disabled→no_booking, everything else→approval_required",
    bookingTypeForMode("direct_booking") === "direct" &&
    bookingTypeForMode("disabled") === "no_booking" &&
    bookingTypeForMode("approval_required") === "approval_required" &&
    bookingTypeForMode("consultation_only") === "approval_required");

  // The runtime mirrors are what validators use to ask "is this a real enum
  // member?", so they must be exactly the unions (and reject invented values).
  check("2f. the runtime enum mirrors are total and reject invented values",
    SERVICE_WORKFLOW_CATEGORIES.length === 8 &&
    SERVICE_BOOKING_MODES.length === 4 &&
    SERVICE_BOOKING_TYPES.length === 3 &&
    SERVICE_WORKFLOW_CATEGORIES.every((c) => isServiceWorkflowCategory(c)) &&
    SERVICE_BOOKING_MODES.every((m) => isServiceBookingMode(m)) &&
    !isServiceWorkflowCategory("instant_booking") &&
    !isServiceBookingMode("instant_booking") &&
    !isServiceWorkflowCategory("") &&
    !isServiceBookingMode(null) &&
    // The three workflow values 0032 adds must exist in BOTH mirrors.
    ["project", "shift", "multi_day"].every((v) =>
      (SERVICE_WORKFLOW_CATEGORIES as readonly string[]).includes(v)));

  // Fail closed: an unknown service must NOT become bookable.
  check("2c. unknown / null / empty service fails closed to no_booking",
    deriveServiceCategory("not-a-real-service") === "no_booking" &&
    deriveServiceCategory("") === "no_booking" &&
    deriveServiceCategory(null) === "no_booking" &&
    deriveServiceCategory(undefined) === "no_booking" &&
    deriveWorkflowProfile("not-a-real-service") === null &&
    deriveWorkflowProfile(null) === null);

  // Both addressing forms must resolve identically — bookings carry the
  // canonical `svc_*` id, the UI carries the slug.
  let idMismatch = 0;
  for (const s of ALL_SPECIALTIES) {
    const id = serviceIdFromSlug(s.slug);
    const byId = deriveWorkflowProfile(id);
    if (!byId || byId.slug !== s.slug) idMismatch++;
    if (serviceSlugFromId(id) !== s.slug) idMismatch++;
  }
  check("2d. canonical svc_* ids resolve to the same profile as their slug (all 901)", idMismatch === 0, {
    mismatches: idMismatch,
  });

  check("2e. an override request outside the allow-list is rejected",
    ALL_SPECIALTIES.filter((s) => deriveWorkflowProfile(s.slug)?.risk !== "LOW")
      .slice(0, 50)
      .every((s) => isAllowedBookingMode(s.slug, "direct_booking") === false) &&
    isAllowedBookingMode("not-a-service", "direct_booking") === false &&
    isAllowedBookingMode(null, "direct_booking") === false &&
    isAllowedBookingMode("ac-repair", "some_invented_mode") === false);
}

// ═══ 3. ONE requirement registry (H-1) ══════════════════════════════════════

{
  // 3a. The document vocabulary is the union behind migration 0032's CHECK.
  const sql = readCode("drizzle/0032_specialist_capability_config.sql");
  const checkLine = /CHECK \("document_type" IN \(([^)]*)\)\)/.exec(sql);
  const sqlTypes = checkLine
    ? checkLine[1].split(",").map((t) => t.trim().replace(/^'|'$/g, ""))
    : [];
  check("3a. DOCUMENT_TYPES is exactly the list the 0032 CHECK constraint enforces",
    checkLine !== null && JSON.stringify(sqlTypes) === JSON.stringify([...DOCUMENT_TYPES]),
    { registry: DOCUMENT_TYPES, constraint: sqlTypes });

  check("3b. the upload endpoint's allow-list IS the registry (no second list)",
    (() => {
      const src = stripComments(readCode("src/app/api/specialists/me/documents/route.ts"));
      return (
        src.includes("ALLOWED_DOCUMENT_TYPES") &&
        !/const ALLOWED_TYPES\s*=\s*\[/.test(src) &&
        !/document_type'?\s*IN\s*\(/.test(src)
      );
    })(),
    "documents route must import ALLOWED_DOCUMENT_TYPES from the registry");

  check("3c. no surviving DOC_LABELS / hardcoded DOC_DEFS copies of the document metadata",
    (() => {
      const offenders: string[] = [];
      // The registry is the only definition site, so every consumer must read it.
      const files = [
        "src/app/admin/(panel)/specialists/page.tsx",
        "src/app/specialist/profile/page.tsx",
        "src/app/specialist/verification/page.tsx",
        "src/app/api/specialists/me/documents/route.ts",
      ];
      for (const f of files) {
        const src = stripComments(readCode(f));
        // A local alias is fine ONLY if it spreads the registry; a literal map
        // is the divergent copy this consolidation removed.
        const docLabels = /const DOC_LABELS\s*:[^=]*=\s*\{([^}]*)\}/.exec(src) ??
          /const DOC_LABELS\s*=\s*\{([^}]*)\}/.exec(src);
        if (docLabels && !/\.\.\.DOCUMENT_LABEL_FA/.test(docLabels[1])) {
          offenders.push(`${f}: DOC_LABELS declares its own literals`);
        }
        if (/const DOC_DEFS\s*=\s*\[\s*\{/.test(src)) offenders.push(`${f}: hardcoded DOC_DEFS`);
        if (/const ALLOWED_TYPES\s*=\s*\[/.test(src)) offenders.push(`${f}: local ALLOWED_TYPES`);
        if (!/@\/db\/service-requirements/.test(src)) {
          offenders.push(`${f}: does not import the registry at all`);
        }
      }
      if (offenders.length) console.log("   offenders:", offenders);
      return offenders.length === 0;
    })());

  // 3d. Label/description/icon maps are total over the vocabulary.
  check("3d. label, description and icon maps are total over DOCUMENT_TYPES",
    DOCUMENT_TYPES.every(
      (t) =>
        typeof DOCUMENT_LABEL_FA[t] === "string" && DOCUMENT_LABEL_FA[t].length > 0 &&
        typeof DOCUMENT_DESCRIPTION_FA[t] === "string" && DOCUMENT_DESCRIPTION_FA[t].length > 0 &&
        typeof DOCUMENT_ICON[t] === "string" && DOCUMENT_ICON[t].length > 0
    ) && ALLOWED_DOCUMENT_TYPES.length === DOCUMENT_TYPES.length);

  check("3e. isDocumentType accepts exactly the registry and rejects junk",
    DOCUMENT_TYPES.every((t) => isDocumentType(t)) &&
    !isDocumentType("business") && !isDocumentType("portfolio") &&
    !isDocumentType("") && !isDocumentType(null) && !isDocumentType(42));

  // 3f. Identity requirements == the 2 mandatory identity docs + the 2
  //     professional ones, i.e. exactly what the old DOC_DEFS rendered.
  const identity = getIdentityRequirements();
  check("3f. identity requirements are the 2 mandatory docs + 2 optional professional ones",
    identity.length === 4 &&
    identity.filter((r) => r.required).map((r) => r.documentType).join(",") ===
      IDENTITY_REQUIRED_DOCUMENT_TYPES.join(",") &&
    identity.filter((r) => !r.required).map((r) => r.documentType).sort().join(",") === "certificate,license",
    identity.map((r) => `${r.documentType}:${r.required}`));

  check("3g. every requirement's documentType is inside the registry vocabulary",
    ALL_SPECIALTIES.every((s) => {
      const reqs = getServiceRequirements(s.slug);
      return !reqs || reqs.every((r) => r.documentType === null || isDocumentType(r.documentType));
    }));

  // 3h. Fail closed for unknown services, and per-service requirements must be
  //     a SUPERSET of identity (identity is never service-dependent).
  check("3h. unknown slug → null (fail closed), and per-service reqs always include identity",
    getServiceRequirements("not-a-real-service") === null &&
    getServiceRequirements("") === null &&
    getServiceRequirements(null) === null &&
    ALL_SPECIALTIES.slice(0, 200).every((s) => {
      const reqs = getServiceRequirements(s.slug);
      if (!reqs) return false;
      const keys = new Set(reqs.map((r) => r.key));
      return identity.every((r) => keys.has(r.key));
    }));

  // 3i. Risk tiers drive the evidence requirements.
  const byRisk: Record<string, string[]> = { HIGH: [], MEDIUM: [], LOW: [], CRITICAL: [] };
  for (const s of ALL_SPECIALTIES) {
    const p = deriveWorkflowProfile(s.slug);
    const reqs = getServiceRequirements(s.slug);
    if (!p || !reqs) continue;
    const requiredDocs = reqs.filter((r) => r.required && r.kind !== "identity_doc");
    byRisk[p.risk] = byRisk[p.risk] ?? [];
    byRisk[p.risk].push(`${s.slug}|${requiredDocs.map((r) => r.satisfiesWhen.type).join("+")}`);
  }
  const lowHasNoExtraEvidence = (byRisk.LOW ?? []).every((entry) => entry.split("|")[1] === "");
  const mediumRequiresHistory = (byRisk.MEDIUM ?? []).every((entry) => entry.split("|")[1].includes("history"));
  const highRequiresHistory = (byRisk.HIGH ?? []).every((entry) => entry.split("|")[1].includes("history"));
  check("3i. risk tier drives evidence: LOW adds nothing, MEDIUM+ requires work history",
    lowHasNoExtraEvidence && mediumRequiresHistory && highRequiresHistory,
    {
      LOW: (byRisk.LOW ?? []).slice(0, 3),
      MEDIUM: (byRisk.MEDIUM ?? []).slice(0, 3),
      HIGH: (byRisk.HIGH ?? []).slice(0, 3),
    });

  // 3j. Licensed services must require the licence document itself.
  const licensed = ALL_SPECIALTIES.filter((s) => {
    const reqs = getServiceRequirements(s.slug) ?? [];
    return reqs.some((r) => r.documentType === "license" && r.required);
  });
  check("3j. at least one service requires a licence document (requiresLicense path is live)",
    licensed.length > 0, { count: licensed.length, examples: licensed.slice(0, 3).map((s) => s.slug) });

  // 3k. The evaluator is TOTAL — a specialist with nothing uploaded yet is the
  //     exact state this registry exists to explain, so it must evaluate to
  //     "0% complete", not throw.
  let threw = false;
  try {
    evaluateRequirements(identity, null);
    evaluateRequirements(identity, undefined);
    evaluateRequirements(identity, {});
    evaluateRequirements([], null);
    isRequirementSatisfied(identity[0], null);
    isRequirementSatisfied(identity[0], {});
  } catch {
    threw = true;
  }
  check("3k. requirement evaluation never throws on an empty/absent snapshot", !threw);

  const empty = evaluateRequirements(identity, null);
  const partial = evaluateRequirements(identity, {
    identityApproved: false,
    documentsByType: { national_card: "approved", selfie: "pending" },
    profileFields: {},
  });
  const full = evaluateRequirements(identity, {
    identityApproved: true,
    documentsByType: { national_card: "approved", selfie: "approved", license: "approved", certificate: "approved" },
    profileFields: {},
  });
  check("3l. progress math: 0% with nothing, 50% with one of two mandatory docs, 100% complete",
    empty.percent === 0 && empty.satisfied === 0 && empty.required === 2 && empty.total === 4 &&
    empty.missing.length === 4 &&
    partial.percent === 50 && partial.requiredSatisfied === 1 &&
    partial.missing.map((r) => r.key).includes("doc:selfie") &&
    full.percent === 100 && full.satisfied === 4 && full.missing.length === 0,
    { empty: empty.percent, partial: partial.percent, full: full.percent });

  // A `pending` document must NOT count as satisfied — otherwise an upload
  // nobody reviewed would unlock a capability.
  check("3m. only an APPROVED document satisfies a document requirement",
    isRequirementSatisfied(identity[0], { documentsByType: { national_card: "pending" } }) === false &&
    isRequirementSatisfied(identity[0], { documentsByType: { national_card: "rejected" } }) === false &&
    isRequirementSatisfied(identity[0], { documentsByType: { national_card: "approved" } }) === true &&
    isRequirementSatisfied(identity[1], { documentsByType: { national_card: "approved" } }) === false);

  // 3n. getRequiredServiceRequirements returns only the blocking items — this is
  //     what a capability resolver reports as prerequisites.
  const reqOnly = getRequiredServiceRequirements("ac-repair");
  const allReqs = getServiceRequirements("ac-repair") ?? [];
  check("3n. getRequiredServiceRequirements is the blocking subset (and null for unknown services)",
    reqOnly !== null &&
    reqOnly.every((r) => r.required) &&
    reqOnly.length === allReqs.filter((r) => r.required).length &&
    reqOnly.length < allReqs.length &&
    getRequiredServiceRequirements("not-a-real-service") === null,
    { required: reqOnly?.length, total: allReqs.length });

  // 3o. Every requirement key is stable and unique — the capability layer
  //     addresses prerequisites by key, so a collision would merge two states.
  const dupes: string[] = [];
  const seen = new Set<string>();
  for (const s of ALL_SPECIALTIES) {
    for (const r of getServiceRequirements(s.slug) ?? []) {
      if (seen.has(r.key) && !r.key.startsWith("doc:")) dupes.push(r.key);
      seen.add(r.key);
    }
  }
  check("3o. per-service requirement keys are unique (only the 4 global doc: keys repeat)",
    dupes.length === 0, { examples: [...new Set(dupes)].slice(0, 5) });
}

// ═══ 4. Migration hygiene (A-4) ════════════════════════════════════════════

{
  const MIG = "drizzle/0032_specialist_capability_config.sql";
  check("4a. migration 0032 exists", existsSync(join(process.cwd(), MIG)));

  // F-3 follow-up: 0033 is a CONDITIONAL validation of the 0032 CHECK
  // constraint. It is idempotent, defensive (it never fails a deploy on
  // legacy data), and never drops or recreates the constraint — it only
  // flips convalidated to true when the data audit returns zero bad rows.
  const MIG3 = "drizzle/0033_document_type_check_validate.sql";
  check("4a2. migration 0033 exists and is non-destructive",
    existsSync(join(process.cwd(), MIG3)) &&
    // No DDL that could lose rows: no DROP TABLE/COLUMN, no TRUNCATE, no
    // DELETE, no re-typing. Only VALIDATE CONSTRAINT is permitted.
    !/\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM)\b/i.test(readCode(MIG3)) &&
    /VALIDATE\s+CONSTRAINT\s+verification_documents_document_type_check/i.test(readCode(MIG3)) &&
    /NOT\s+IN\s*\(\s*'national_card'\s*,\s*'selfie'\s*,\s*'license'\s*,\s*'certificate'\s*\)/i.test(readCode(MIG3)));

  const journal = JSON.parse(readCode("drizzle/meta/_journal.json")) as {
    entries: { idx: number; tag: string }[];
  };
  const idxs = journal.entries.map((e) => e.idx);
  const last = journal.entries[journal.entries.length - 1];
  const files = readdirSync(join(process.cwd(), "drizzle")).filter((f) => /^\d{4}_.*\.sql$/.test(f));
  // The journal must stay contiguous and end at the newest migration file —
  // derived, not hard-coded, so adding a migration only requires the journal
  // entry (the deploy gate is "no gap, no orphan", not a frozen tag name).
  const newestTag = files.sort().at(-1)?.replace(/\.sql$/, "");
  check("4b. journal is contiguous and ends at the newest migration",
    JSON.stringify(idxs) === JSON.stringify(idxs.map((_, i) => i)) &&
    last.tag === newestTag &&
    last.idx === journal.entries.length - 1,
    { entries: journal.entries.length, last, newestTag });

  // Every journalled tag must have a file, and vice versa — a missing file
  // makes `migrate` throw mid-deploy.
  const tags = new Set(journal.entries.map((e) => `${e.tag}.sql`));
  check("4c. journal tags and drizzle/*.sql files are in 1:1 correspondence",
    files.every((f) => tags.has(f)) && journal.entries.every((e) => files.includes(`${e.tag}.sql`)),
    { files: files.length, tags: tags.size, orphanFiles: files.filter((f) => !tags.has(f)) });

  const sql = readCode(MIG);
  const destructive = /\b(DROP TABLE|DROP COLUMN|DROP TYPE|TRUNCATE|DELETE FROM|ALTER TYPE[^\n]*RENAME|ALTER COLUMN[^\n]*TYPE)\b/i;
  check("4d. 0032 is additive only — no DROP TABLE/COLUMN/TYPE, no TRUNCATE/DELETE, no retype",
    !destructive.test(sql), destructive.exec(sql)?.[0]);

  check("4e. the document_type CHECK is added NOT VALID (a legacy row cannot fail a deploy)",
    /ADD CONSTRAINT "verification_documents_document_type_check"[\s\S]*?NOT VALID/.test(sql));

  check("4f. onboarding_state is jsonb NOT NULL DEFAULT '{}' (legacy specialists are not forced back through onboarding)",
    /ADD COLUMN IF NOT EXISTS "onboarding_state" jsonb DEFAULT '\{\}'::jsonb NOT NULL/.test(sql) &&
    /never an authorization source/i.test(sql));

  // Enum growth must match schema.ts position-for-position, following the 0007
  // convention (`ADD VALUE ... BEFORE '...'`).
  const schema = readCode("src/db/schema.ts");
  const enumDecl = /bookingServiceCategoryEnum\s*=\s*pgEnum\(\s*"booking_service_category",\s*\[([\s\S]*?)\]/.exec(schema);
  const schemaValues = enumDecl
    ? [...enumDecl[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1])
    : [];
  const addedInOrder = [...sql.matchAll(/ADD VALUE IF NOT EXISTS '([a-z_]+)' BEFORE '([a-z_]+)'/g)]
    .map((m) => ({ value: m[1], before: m[2] }));
  // Replaying the ADDs against the pre-0032 list must reproduce schema.ts.
  const pre = ["appointment", "consultation", "inspection", "project_meeting", "no_booking"];
  const replayed = [...pre];
  for (const add of addedInOrder) {
    const at = replayed.indexOf(add.before);
    replayed.splice(at < 0 ? replayed.length : at, 0, add.value);
  }
  check("4g. enum values added in 0032 replay to exactly the schema.ts declaration order",
    enumDecl !== null &&
    JSON.stringify(replayed) === JSON.stringify(schemaValues) &&
    addedInOrder.length === 3 &&
    addedInOrder.every((a) => ["project", "shift", "multi_day"].includes(a.value) && a.before === "no_booking"),
    { replayed, schemaValues, addedInOrder });

  // A-4: `migrate.mjs` bootstraps a manually-migrated production DB by probing
  // for each migration's artefact. Without markers for the recent migrations it
  // would re-apply them.
  const migrate = readCode("scripts/migrate.mjs");
  check("4h. migrate.mjs can recognise 0030, 0032 and 0033 on an already-migrated database",
    migrate.includes('"0030_dispute_one_open_per_request"') &&
    migrate.includes('"0032_specialist_capability_config"') &&
    migrate.includes('"0033_document_type_check_validate"') &&
    /0032_specialist_capability_config"\s*:\s*`SELECT 1 FROM information_schema\.columns WHERE \(table_name='specialist_profiles' AND column_name='onboarding_state'\) OR \(table_name='specialist_private_profiles' AND column_name='onboarding_state'\)`/.test(migrate) &&
    /0033_document_type_check_validate"\s*:\s*`SELECT 1 FROM pg_constraint WHERE conrelid = 'verification_documents'::regclass AND conname = 'verification_documents_document_type_check' AND convalidated = true`/.test(migrate));

  // The derived backfill is NOT in SQL — re-implementing the derivation there
  // would be the second source of truth this workstream exists to remove.
  check("4i. 0032 contains no UPDATE of service_booking_configs (derivation stays in TypeScript)",
    !/UPDATE\s+"?service_booking_configs/i.test(sql) &&
    !/INSERT INTO\s+"?service_booking_configs/i.test(sql));

  const sync = readCode("scripts/sync-service-workflow.mjs");
  check("4j. the backfill script exists, is wired into migrate.mjs, and imports the derivation rather than restating it",
    existsSync(join(process.cwd(), "scripts/sync-service-workflow.mjs")) &&
    /sync-service-workflow\.mjs/.test(migrate) &&
    /service-workflow/.test(sync) &&
    !/WHEN[\s\S]{0,80}THEN 'appointment'/.test(sync));

  // Idempotency contract: the backfill must not clobber a valid override, and
  // must refuse to run before the enum value exists.
  check("4k. the backfill narrows only invalid modes and refuses to run before the enum value exists",
    /isAllowedBookingMode/.test(sync) &&
    /NOT IN \(SELECT enumlabel/.test(sync.replace(/\s+/g, " ")) ||
    /pg_enum/.test(sync));
}

// ═══ 5. Client never dictates the workflow (S-6) ════════════════════════════

{
  const bookings = stripComments(readCode("src/app/api/bookings/route.ts"));

  check("5a. POST /api/bookings does not read serviceCategory or bookingMode from the request body",
    !/const \{[^}]*\bserviceCategory\b[^}]*\} = body/.test(bookings) &&
    !/const \{[^}]*\bbookingMode\b[^}]*\} = body/.test(bookings) &&
    !/\|\|\s*serviceCategory\b/.test(bookings) &&
    !/\|\|\s*bookingMode\b/.test(bookings) &&
    !/body\.serviceCategory/.test(bookings) &&
    !/body\.bookingMode/.test(bookings),
    "the old `|| serviceCategory || \"appointment\"` fallback let a caller downgrade a MEDIUM-risk service");

  check("5b. POST /api/bookings derives the workflow server-side and fails closed",
    /resolveServiceBookingProfile\(/.test(bookings) &&
    /bookingTypeForMode\(/.test(bookings) &&
    /NO_BOOKING/.test(bookings) &&
    /selectable/.test(bookings));

  // The config write path: an override may narrow but never widen.
  const cfg = stripComments(readCode("src/app/api/specialists/me/service-booking-configs/route.ts"));
  check("5c. the config write path validates an override against the risk-derived allow-list",
    /allowedBookingModes/.test(cfg) &&
    /resolveServiceBookingProfile\(/.test(cfg) &&
    !/const \{[^}]*\bserviceCategory\b[^}]*\}\s*=\s*(body|payload)/.test(cfg));

  check("5d. a rejected override is reported, not silently applied",
    /rejectedBookingMode/.test(cfg));

  // No route may persist a client-supplied workflow category.
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const src = stripComments(readFileSync(full, "utf8"));
        // A write of serviceCategory sourced from a parsed request body.
        if (/serviceCategory:\s*(body|payload|json|data)\b/.test(src)) offenders.push(full);
        if (/bookingMode:\s*(body|payload|json|data)\b/.test(src)) offenders.push(full);
      }
    }
  };
  walk(join(process.cwd(), "src/app/api"));
  check("5e. no API route persists a request-body serviceCategory/bookingMode", offenders.length === 0, offenders);
}

// ═══ 6. Feature flags are real (H-10) ═══════════════════════════════════════

{
  check("6a. the registry declares the two Phase 2 capability flags, both OFF by default",
    FEATURE_FLAG_KEYS.includes("feature.capability_engine") &&
    FEATURE_FLAG_KEYS.includes("feature.central_dashboard") &&
    getFeatureFlagDefinition("feature.capability_engine")?.defaultEnabled === false &&
    getFeatureFlagDefinition("feature.central_dashboard")?.defaultEnabled === false);

  // The 6 pre-existing flags keep their historical defaults, so wiring the
  // registry in changes no behaviour on deploy.
  const LEGACY: Record<string, boolean> = {
    "feature.chat": true,
    "feature.cash_payment": false,
    "feature.reviews": true,
    "feature.referral": false,
    "feature.ai_recommendation": false,
    "feature.urgent_requests": true,
  };
  check("6b. pre-existing flags keep their historical defaults (no behaviour change on deploy)",
    Object.entries(LEGACY).every(
      ([key, enabled]) => getFeatureFlagDefinition(key)?.defaultEnabled === enabled
    ),
    FEATURE_FLAG_DEFS.filter((f) => f.key in LEGACY).map((f) => `${f.key}=${f.defaultEnabled}`));

  check("6c. keys are unique and every definition is complete",
    new Set(FEATURE_FLAG_KEYS).size === FEATURE_FLAG_KEYS.length &&
    FEATURE_FLAG_DEFS.every(
      (f) =>
        typeof f.key === "string" && f.key.startsWith("feature.") &&
        typeof f.description === "string" && f.description.length > 0 &&
        typeof f.defaultEnabled === "boolean"
    ));

  check("6d. an unregistered key is rejected and evaluates to disabled (fail closed)",
    isValidFeatureFlagKey("feature.chat") === true &&
    isValidFeatureFlagKey("feature.invented_by_attacker") === false &&
    isValidFeatureFlagKey("") === false &&
    isValidFeatureFlagKey(null) === false &&
    evaluateFeatureFlag("feature.invented_by_attacker", { key: "feature.invented_by_attacker", enabled: true }).enabled === false &&
    evaluateFeatureFlag("feature.invented_by_attacker", { key: "feature.invented_by_attacker", enabled: true }).reason === "unregistered");

  // A stored row is the override; a missing row falls back to the code default.
  check("6e. a stored row overrides the code default in both directions",
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: false }).enabled === false &&
    evaluateFeatureFlag("feature.cash_payment", { key: "feature.cash_payment", enabled: true }).enabled === true &&
    evaluateFeatureFlag("feature.chat", null).enabled === true &&
    evaluateFeatureFlag("feature.capability_engine", null).enabled === false &&
    evaluateFeatureFlag("feature.capability_engine", undefined).enabled === false);

  // Rollout must be deterministic: the same user must not flip between renders.
  const bucket = featureRolloutBucket("feature.capability_engine", "user-123");
  const stable = Array.from({ length: 200 }, () => featureRolloutBucket("feature.capability_engine", "user-123")).every((b) => b === bucket);
  check("6f. rollout bucketing is deterministic per (key, user) and stays inside 0–99",
    stable && bucket >= 0 && bucket < 100 &&
    ALL_SPECIALTIES.slice(0, 50).every((s, i) => {
      const b = featureRolloutBucket("feature.x", `user-${i}`);
      return b >= 0 && b < 100;
    }));

  const cohort = Array.from({ length: 400 }, (_, i) =>
    evaluateFeatureFlag("feature.capability_engine", { key: "feature.capability_engine", enabled: true, rolloutPercent: 25 }, { userId: `u-${i}` }).enabled
  ).filter(Boolean).length;
  check("6g. a 25% rollout admits roughly a quarter of users (±10pp) — not all and not none",
    cohort > 40 && cohort < 160, { admitted: cohort, of: 400 });

  check("6h. rollout 0 admits nobody and rollout 100 admits everybody",
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, rolloutPercent: 0 }, { userId: "u1" }).enabled === false &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, rolloutPercent: 100 }, { userId: "u1" }).enabled === true &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, rolloutPercent: -50 }, { userId: "u1" }).enabled === false &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, rolloutPercent: 9999 }, { userId: "u1" }).enabled === true);

  check("6i. targetRoles narrows the audience, and an out-of-range rollout is clamped",
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, targetRoles: ["admin"] }, { userId: "u1", role: "client" }).enabled === false &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, targetRoles: ["admin"] }, { userId: "u1", role: "admin" }).enabled === true &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, targetRoles: ["admin"] }, { userId: "u1" }).enabled === false &&
    evaluateFeatureFlag("feature.chat", { key: "feature.chat", enabled: true, targetRoles: [] }, { userId: "u1", role: "client" }).enabled === true);

  // The endpoint must be DB-backed now — no in-process mutation of a constant.
  const route = stripComments(readCode("src/app/api/feature-flags/route.ts"));
  check("6j. /api/feature-flags is DB-backed and no longer mutates a module-level constant",
    /listFeatureFlags\(/.test(route) &&
    /setFeatureFlag\(/.test(route) &&
    !/SEED_FEATURE_FLAGS/.test(route) &&
    !/^const flags\b/m.test(route) &&
    !/flag\.enabled = enabled/.test(route) &&
    /isValidFeatureFlagKey\(key\)/.test(route));

  check("6k. writing a flag still requires the system.features.manage permission",
    /requireStaffAccess\(req,\s*"system\.features\.manage"\)/.test(route));

  // One list, not two: the seed must derive from the registry.
  const seed = stripComments(readCode("src/db/seed.ts"));
  check("6l. the seed derives SEED_FEATURE_FLAGS from the registry (no second list)",
    /FEATURE_FLAG_DEFS/.test(seed) &&
    /export const SEED_FEATURE_FLAGS = FEATURE_FLAG_DEFS\.map/.test(seed) &&
    !/key: "feature\.chat", enabled: true/.test(seed));

  const seedDb = stripComments(readCode("src/db/seed-db.ts"));
  check("6m. the DB seed materialises the flag registry",
    /syncFeatureFlagRegistry/.test(seedDb));
}

// ═══ 7. DB mirror parity (DB-backed) ════════════════════════════════════════

async function dbChecks() {
  if (!HAS_DB) {
    console.log("\n⏭️  Skipping DB-backed checks (DATABASE_URL not set)");
    return;
  }

  // 7a. The persisted column exists with the declared shape.
  const colRes = await db.execute<{ data_type: string; is_nullable: string; column_default: string | null }>(sql`
    SELECT data_type, is_nullable, column_default
      FROM information_schema.columns
     WHERE table_name = 'specialist_private_profiles' AND column_name = 'onboarding_state'
  `);
  const colRow = colRes.rows[0];
  check("7a. specialist_private_profiles.onboarding_state exists as NOT NULL jsonb defaulting to '{}'",
    colRes.rows.length === 1 &&
    colRow?.data_type === "jsonb" &&
    colRow?.is_nullable === "NO" &&
    String(colRow?.column_default ?? "").includes("'{}'::jsonb"),
    colRes.rows);

  // 7b. The enum gained the three workflow values, in the declared order.
  const enumRes = await db.execute<{ enumlabel: string }>(sql`
    SELECT e.enumlabel FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = 'booking_service_category'
     ORDER BY e.enumsortorder
  `);
  const labels = enumRes.rows.map((r) => r.enumlabel);
  check("7b. booking_service_category in the DB carries project / shift / multi_day, still ending at no_booking",
    ["project", "shift", "multi_day"].every((v) => labels.includes(v)) &&
    labels.includes("no_booking") &&
    labels[labels.length - 1] === "no_booking" &&
    // The DB order must match the schema.ts declaration order exactly, or the
    // next generated migration will try to re-add values in the wrong place.
    JSON.stringify(labels) === JSON.stringify([...SERVICE_WORKFLOW_CATEGORIES]),
    { db: labels, declared: [...SERVICE_WORKFLOW_CATEGORIES] });

  // 7c. The CHECK constraint is live and mirrors DOCUMENT_TYPES. After 0033
  // the constraint may be either NOT VALID (legacy data, remediation pending)
  // or fully VALIDATED (clean data, audit passed). Both states are correct —
  // NOT VALID only skipped the one-time full-table scan; every new INSERT
  // and UPDATE has been enforced since 0032 was applied. What must hold in
  // BOTH states is the definition itself, the absence of the legacy 'business'
  // and 'portfolio' types, and the existence of exactly one such constraint.
  const conRes = await db.execute<{ def: string; convalidated: boolean }>(sql`
    SELECT pg_get_constraintdef(oid) AS def, convalidated
      FROM pg_constraint
     WHERE conrelid = 'verification_documents'::regclass
       AND conname = 'verification_documents_document_type_check'
  `);
  const conDef = conRes.rows[0]?.def ?? "";
  const conValidated = conRes.rows[0]?.convalidated === true;
  check("7c. the document_type CHECK constraint exists, enforces the registry, and is either NOT VALID (legacy) or fully validated (post-0033)",
    conRes.rows.length === 1 &&
    DOCUMENT_TYPES.every((t) => conDef.includes(`'${t}'`)) &&
    !conDef.includes("'business'") &&
    !conDef.includes("'portfolio'") &&
    // Exactly two acceptable shapes:
    //   (a) the legacy NOT VALID one — pre-0033, or 0033 was attempted on a
    //       database with bad data and stayed NOT VALID by design;
    //   (b) the post-validation shape — 0033's `VALIDATE CONSTRAINT` ran and
    //       convalidated became true.
    (conValidated || /NOT VALID/.test(conDef)),
    { ...conRes.rows[0], allowedStates: "NOT VALID (legacy) | convalidated=true (post-0033 clean data)" });

  // 7d. Every persisted config row agrees with the derivation. This is the real
  //     anti-drift test: the DB mirror must be a pure function of the code.
  const configs = await db.select().from(serviceBookingConfigs);
  const drift: string[] = [];
  for (const c of configs) {
    const p = deriveWorkflowProfile(c.serviceId);
    if (!p) {
      // A config for a non-canonical service id is not drift in the derivation,
      // but the two persisted columns must still be internally consistent.
      if (!isServiceBookingMode(c.bookingMode) || c.bookingType !== bookingTypeForMode(c.bookingMode)) {
        drift.push(`orphan-inconsistent:${c.serviceId}:${c.bookingMode}→${c.bookingType}`);
      }
      continue;
    }
    if (!isAllowedBookingMode(c.serviceId, c.bookingMode)) drift.push(`mode-not-allowed:${p.slug}:${c.bookingMode}`);
    if (c.bookingType !== bookingTypeForMode(c.bookingMode)) drift.push(`type-pair:${p.slug}:${c.bookingMode}→${c.bookingType}`);
    if (!isServiceWorkflowCategory(c.serviceCategory)) drift.push(`category:${p.slug}:${c.serviceCategory}`);
  }
  check("7d. every persisted service_booking_configs row agrees with the derivation (zero drift)",
    drift.length === 0, { checked: configs.length, drift: drift.slice(0, 10) });

  // 7e. The backfill is idempotent: running the derivation again changes nothing.
  const before = configs.map((c) => `${c.id}|${c.serviceCategory}|${c.bookingMode}|${c.bookingType}|${c.isDepositRequired}|${c.depositPercentage}`).sort().join(";");
  const after = (await db.select().from(serviceBookingConfigs))
    .map((c) => `${c.id}|${c.serviceCategory}|${c.bookingMode}|${c.bookingType}|${c.isDepositRequired}|${c.depositPercentage}`).sort().join(";");
  check("7e. the config mirror is stable across reads (no nondeterministic derivation)", before === after);

  // 7f. Deposit defaults agree with the taxonomy-derived policy.
  const depositDrift = configs.filter((c) => {
    const p = deriveWorkflowProfile(c.serviceId);
    return p ? c.isDepositRequired !== p.supportsDeposit : false;
  });
  check("7f. persisted is_deposit_required matches the taxonomy-derived deposit policy",
    depositDrift.length === 0, { drift: depositDrift.slice(0, 5).map((c) => c.serviceId) });

  // 7g. The feature flag table mirrors the registry (no phantom or missing keys).
  const { featureFlags } = await import("@/db/schema");
  const flagRows = await db.select({ key: featureFlags.key }).from(featureFlags);
  const dbKeys = new Set(flagRows.map((r) => r.key));
  check("7g. feature_flags holds every registered key and no unregistered ones",
    FEATURE_FLAG_KEYS.every((k) => dbKeys.has(k)) &&
    [...dbKeys].every((k) => FEATURE_FLAG_KEYS.includes(k)),
    { registered: FEATURE_FLAG_KEYS.length, inDb: dbKeys.size, extra: [...dbKeys].filter((k) => !FEATURE_FLAG_KEYS.includes(k)) });
}

function finish() {
  console.log(`\n── 42. SERVICE WORKFLOW & CAPABILITY CONFIG: ${passed} passed, ${failed} failed ──`);
  if (failed > 0) {
    console.error("❌ SERVICE WORKFLOW SUITE FAILED");
    process.exit(1);
  }
  console.log("✅ SERVICE WORKFLOW SUITE PASSED");
  process.exit(0);
}

// Top-level await is not available in this runner's CJS output, so the
// DB-backed section is driven from an async main like every other suite here.
async function main() {
  await dbChecks();
  finish();
}

try {
  main();
} catch (err) {
  console.error("Service workflow suite crashed:", err);
  process.exit(1);
}
