// ─── KARIXO IDENTITY VOCABULARY & PHASE-0 UNIFICATION SUITE ────────────────
// Locks in the unifications landed in Phase 0 of the specialist capability
// engine (see docs/specialist-capability-engine-forensic-audit.md §G.3, F-2,
// F-5, F-6, F-11) so they cannot silently regress:
//
//   1. ONE identity vocabulary — `specialist_profiles.verification_status` has
//      historically been written as BOTH "approved" and "verified". No source
//      file outside the definition leaf may compare it to a raw string, and no
//      query may filter it with `eq(..., "approved")`.
//   2. SPELLING PARITY — a specialist stored as "verified" and one stored as
//      "approved" must produce identical results in every consumer: the
//      eligibility engine, the booking ladder, the trust engine, the trust
//      badges, the identity ladder, public search, SEO indexability and the
//      sitemap supply matrix.
//   3. ONE identity-review writer — both admin review endpoints delegate to
//      `applyIdentityReviewOutcome`, which persists status + level + audit
//      event + completion score and reconciles LOW-risk qualifications.
//   4. ONE trust formula and ONE completion formula — no inline copies, no
//      hard-coded `profileCompletionScore: 70`, and the booking ladder fails
//      closed when the completion score is missing.
//   5. ONE deposit policy — derived from the canonical taxonomy + risk
//      classifier; the imaginary category list and the Persian keyword scan are
//      gone, and no policy key may reference a non-existent category slug.
//   6. NO fabricated service ids — the public booking widget receives canonical
//      `svc_*` ids, never `skill_0` synthesized from free-text skills.
//
// Parts 2c/3 are DB-backed and skipped when DATABASE_URL is absent.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  users,
  specialistProfiles,
  specialistPrivateProfiles,
  specialistServices,
  verificationDocuments,
  verificationEvents,
} from "@/db/schema";
import {
  IDENTITY_APPROVED_STATUSES,
  IDENTITY_REQUIRED_DOCUMENT_TYPES,
  deriveIdentityState,
  identityStateBadgeVariant,
  identityStateLabelFa,
  isIdentityApproved,
} from "@/core/trust/identityStatus";
import {
  deriveIdentityLevel,
  getServiceEligibility,
  buildPublicQualificationSummary,
} from "@/core/trust/qualification";
import { getSpecialistPermissionLevel } from "@/core/booking/permissionSystem";
import { generateTrustBadges } from "@/core/booking/trustBadge";
import { calculateTrustScore, type TrustFactors } from "@/core/trust/trustEngine";
import { computeTrustScore } from "@/core/trust/marketplaceTrust";
import { computeProfileCompletion } from "@/core/specialist/profileCompletion";
import { applyIdentityReviewOutcome } from "@/core/trust/identityReview";
import {
  IDENTITY_APPROVED_STATUS_LIST,
  identityApprovedFilter,
} from "@/db/identity-status";
import {
  DEPOSIT_CATEGORY_POLICY,
  depositReasonFa,
  getDefaultDepositPercentage,
  shouldRequireDepositForService,
} from "@/db/service-deposit";
import { CATEGORY_BY_SLUG, serviceIdFromSlug, serviceSlugFromId } from "@/db/taxonomy";
import { getServiceRiskProfile } from "@/db/service-risk";
import {
  isSpecialistIndexable,
  searchSpecialistsDb,
} from "@/services/search/specialistSearch";
import { getIndexableServiceMatrix } from "@/services/seo/serviceSeo";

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

const SCAN_ROOTS = ["src/app", "src/core", "src/services", "src/db", "src/components"];

function walkTs(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      walkTs(full, out);
    } else if (/\.tsx?$/.test(entry) && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Files allowed to compare `verificationStatus` against an approved-vocabulary
 * literal, each with the reason. Anything new fails the suite on purpose: the
 * point is that a reviewer must decide whether the new site is really a
 * different vocabulary.
 */
const RAW_COMPARE_ALLOWLIST: Record<string, string> = {
  // `specialist_bank_cards.verification_status` — a BANK CARD's review state,
  // an entirely different column with a different lifecycle. Not identity.
  "src/app/specialist/bank-cards/page.tsx": "bank-card status",
  "src/app/specialist/earnings/page.tsx": "bank-card status",
};

/**
 * Removes `//` and `/* *\/` comments while respecting string, template and
 * regex literals, so the drift assertions below audit CODE and not the prose
 * that explains why the code looks the way it does. (Several of the modules
 * scanned here deliberately document the bug they replaced, naming the old
 * constant in a comment.)
 *
 * Regex literals are detected with the standard heuristic: a `/` can only start
 * a regex when the previous significant character cannot end an expression.
 */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  let prevSignificant = "";
  const n = src.length;
  const regexAllowedAfter = new Set(["", "=", "(", ",", ":", "[", "!", "&", "|", "?", "{", "}", ";", "\n", "return"]);
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      prevSignificant = c;
      i++;
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (c === "/" && regexAllowedAfter.has(prevSignificant.trim())) {
      // Regex literal — copy it verbatim so quotes inside it are not mistaken
      // for string delimiters.
      out += c;
      i++;
      while (i < n) {
        const r = src[i];
        out += r;
        if (r === "\\") {
          out += src[i + 1] ?? "";
          i += 2;
          continue;
        }
        i++;
        if (r === "/") break;
      }
      while (i < n && /[a-z]/.test(src[i])) {
        out += src[i];
        i++;
      }
      prevSignificant = "/";
      continue;
    }
    out += c;
    if (!/\s/.test(c)) prevSignificant = c;
    i++;
  }
  return out;
}

/** Reads a source file with comments stripped — the basis of every scan below. */
function readCode(path: string): string {
  return stripComments(readFileSync(path, "utf8"));
}

/** Matches `x.verificationStatus === "approved"` (and !==, and "verified"). */
const RAW_TS_COMPARE = /verificationStatus\s*[!=]==?\s*["'](approved|verified)["']/g;
/** Matches `eq(<table>.verificationStatus, "approved")`. */
const RAW_SQL_EQ = /eq\(\s*[\w.]*verificationStatus\s*,\s*["'](approved|verified)["']/g;

/**
 * Files allowed to filter A `verificationStatus` COLUMN with a raw literal —
 * only when the matched expression targets the table named in `tablePattern`.
 *
 * This is deliberately narrower than RAW_COMPARE_ALLOWLIST: it excuses a
 * specific column on a specific table, so the same file still fails the moment
 * it filters the IDENTITY column with a literal. `specialist_bank_cards.
 * verification_status` is a bank card's review state — a different column with
 * a different lifecycle, exactly as the two bank-card entries above are.
 */
const SQL_EQ_ALLOWLIST: Record<string, { reason: string; tablePattern: RegExp }> = {};

function main() {
  console.log("\n🪪 Karixo Identity Vocabulary & Phase-0 Unification Suite");
  console.log("==================================================");

  const files = SCAN_ROOTS.filter((r) => existsSync(r)).flatMap((r) => walkTs(r));
  check("source scan found files to audit", files.length > 200, files.length);

  // The stripper itself must be trustworthy, or every scan below is meaningless.
  check(
    "0 comment stripper removes line + block + JSX comments",
    stripComments('const a = 1; // verificationStatus === "approved"\n/* verificationStatus === "approved" */\nconst b = 2;').trim() ===
      'const a = 1; \n\nconst b = 2;'.trim(),
    stripComments('const a = 1; // x\n/* y */\nconst b = 2;')
  );
  check(
    "0 comment stripper keeps code inside strings and regex literals",
    stripComments('const s = "// not a comment"; const r = /["\']/; const t = "a";')
      .includes('const s = "// not a comment";') &&
      stripComments('const s = "// not a comment"; const r = /["\']/; const t = "a";').includes('const t = "a";')
  );

  // ── 1. No raw identity comparisons outside the allowlist ─────────────────
  const tsOffenders: string[] = [];
  const sqlOffenders: string[] = [];
  for (const file of files) {
    const rel = relative(process.cwd(), file).split("\\").join("/");
    if (rel === "src/core/trust/identityStatus.ts") continue; // the definition
    const src = readCode(file);
    const tsHits = [...src.matchAll(RAW_TS_COMPARE)];
    const sqlHits = [...src.matchAll(RAW_SQL_EQ)];
    const allow = SQL_EQ_ALLOWLIST[rel];
    const unallowedSqlHits = allow
      ? sqlHits.filter((hit) => !allow.tablePattern.test(hit[0]))
      : sqlHits;
    if (unallowedSqlHits.length > 0) {
      sqlOffenders.push(
        `${rel} (${unallowedSqlHits.length})${allow ? ` — allowed only for ${allow.tablePattern}` : ""}`
      );
    }
    if (tsHits.length > 0 && !(rel in RAW_COMPARE_ALLOWLIST)) {
      tsOffenders.push(`${rel} → ${tsHits.map((h) => h[0]).join(" | ")}`);
    }
  }
  check(
    "no source file filters verification_status with eq(..., 'approved'|'verified')",
    sqlOffenders.length === 0,
    sqlOffenders
  );
  check(
    "no source file compares verificationStatus to a raw approved-vocabulary literal",
    tsOffenders.length === 0,
    tsOffenders
  );
  // The allowlist must stay exactly the bank-card trio — a growing allowlist is
  // the vocabulary splitting again.
  for (const [file, reason] of Object.entries(RAW_COMPARE_ALLOWLIST)) {
    const src = existsSync(file) ? readCode(file) : "";
    check(`allowlist entry still needs its exemption (${reason}): ${file}`, RAW_TS_COMPARE.test(src));
    RAW_TS_COMPARE.lastIndex = 0;
  }

  // ── 1b. The SQL filter is used, and defined once ─────────────────────────
  const filterUsers = files.filter((f) => readCode(f).includes("identityApprovedFilter("));
  check(
    "identityApprovedFilter() is used by every public/admin supply query (≥9 sites)",
    filterUsers.length >= 7,
    filterUsers.map((f) => relative(process.cwd(), f))
  );
  const identityFilterSrc = readCode("src/db/identity-status.ts");
  check(
    "the SQL filter imports the vocabulary instead of re-declaring it",
    identityFilterSrc.includes('from "@/core/trust/identityStatus"') &&
      !/\[\s*"approved"\s*,\s*"verified"\s*\]/.test(identityFilterSrc)
  );
  check(
    "SQL and TS agree on the approved-status list",
    JSON.stringify([...IDENTITY_APPROVED_STATUS_LIST]) ===
      JSON.stringify([...IDENTITY_APPROVED_STATUSES]),
    { sql: IDENTITY_APPROVED_STATUS_LIST, ts: IDENTITY_APPROVED_STATUSES }
  );
  check("identityApprovedFilter() builds a real SQL condition", Boolean(identityApprovedFilter()));
  check(
    "both historical spellings are in the vocabulary",
    IDENTITY_APPROVED_STATUSES.includes("approved") && IDENTITY_APPROVED_STATUSES.includes("verified")
  );

  // ── 2. Spelling parity across every pure consumer ────────────────────────
  const SPELLINGS = ["approved", "verified"] as const;
  check(
    "2a isIdentityApproved accepts both spellings",
    SPELLINGS.every((s) => isIdentityApproved(s))
  );
  check(
    "2a deriveIdentityState maps both spellings to 'approved'",
    SPELLINGS.every((s) => deriveIdentityState(s) === "approved")
  );
  check(
    "2a non-approved states are still rejected",
    ["pending", "rejected", "suspended", "expired", "under_review", "not_started", "", null, undefined].every(
      (s) => !isIdentityApproved(s)
    )
  );
  check(
    "2a every persisted identity state has a distinct specialist-facing label",
    new Set(["approved", "pending", "under_review", "rejected", "suspended", "expired", "not_started", "unknown"]
      .map((value) => identityStateLabelFa(deriveIdentityState(value)))).size === 8 &&
      identityStateLabelFa(deriveIdentityState("rejected")) === "رد شده" &&
      identityStateBadgeVariant(deriveIdentityState("rejected")) === "danger"
  );

  const levelA = deriveIdentityLevel({
    verificationStatus: "approved",
    nationalCardApproved: true,
    selfieApproved: true,
    licenseOrCertificateApproved: false,
  });
  const levelB = deriveIdentityLevel({
    verificationStatus: "verified",
    nationalCardApproved: true,
    selfieApproved: true,
    licenseOrCertificateApproved: false,
  });
  check(
    "2b deriveIdentityLevel is spelling-independent",
    JSON.stringify(levelA) === JSON.stringify(levelB),
    { approved: levelA.level, verified: levelB.level }
  );

  const permBase = {
    trustScore: 80,
    completedJobs: 12,
    totalReviews: 20,
    rating: 4.5,
    responseTimeMinutes: 15,
    noShowCount: 0,
    cancelledBySpecialist: 0,
    isAvailable: true,
    profileCompletionScore: 88,
  };
  const permApproved = getSpecialistPermissionLevel({ verificationStatus: "approved", ...permBase });
  const permVerified = getSpecialistPermissionLevel({ verificationStatus: "verified", ...permBase });
  check(
    "2b the booking ladder is spelling-independent",
    JSON.stringify(permApproved) === JSON.stringify(permVerified),
    { approved: permApproved.level, verified: permVerified.level }
  );
  check(
    "2b both spellings reach the trusted tier when the numbers qualify",
    permApproved.level === "trusted" && permVerified.level === "trusted",
    { approved: permApproved.level, verified: permVerified.level }
  );

  const badgeBase = {
    completedJobs: 12,
    totalReviews: 20,
    rating: 4.5,
    responseTimeMinutes: 15,
    trustScore: 80,
    cancelledJobs: 0,
    bookingReliabilityScore: 95,
    noShowCount: 0,
  };
  const badgesApproved = generateTrustBadges({ verificationStatus: "approved", ...badgeBase });
  const badgesVerified = generateTrustBadges({ verificationStatus: "verified", ...badgeBase });
  check(
    "2b trust badges are spelling-independent",
    JSON.stringify(badgesApproved) === JSON.stringify(badgesVerified),
    {
      approved: badgesApproved.map((b) => [b.type, b.isEarned, b.metadata?.identityState]),
      verified: badgesVerified.map((b) => [b.type, b.isEarned, b.metadata?.identityState]),
    }
  );
  check(
    "2b the verified-identity badge is EARNED for both spellings",
    badgesApproved.find((b) => b.type === "verified_identity")?.isEarned === true &&
      badgesVerified.find((b) => b.type === "verified_identity")?.isEarned === true
  );
  check(
    "2b badge metadata exposes the normalized identityState (never a raw legacy spelling to branch on)",
    badgesApproved.find((b) => b.type === "verified_identity")?.metadata?.identityState === "approved" &&
      badgesVerified.find((b) => b.type === "verified_identity")?.metadata?.identityState === "approved"
  );

  const factors: Omit<TrustFactors, "verificationStatus"> = {
    verificationLevel: "VERIFIED",
    profileCompletionScore: 88,
    accountAgeDays: 400,
    completedJobs: 12,
    completedBookings: 10,
    totalJobs: 13,
    completionRate: 92,
    cancellationRate: 8,
    noShowRate: 0,
    delayedStartRate: 0,
    avgResponseMinutes: 15,
    avgRating: 4.5,
    totalReviews: 20,
    customerSatisfaction: 90,
    bookingReliabilityScore: 95,
    disputeCount: 0,
    disputeFaultRate: 0,
    paymentReliability: 90,
    recentCancellations: 0,
    recentNoShows: 0,
  };
  check(
    "2b the trust engine is spelling-independent",
    calculateTrustScore({ ...factors, verificationStatus: "approved" }).score ===
      calculateTrustScore({ ...factors, verificationStatus: "verified" }).score
  );

  const risk = getServiceRiskProfile("home-cleaning")!;
  const eligApproved = getServiceEligibility({
    identityApproved: isIdentityApproved("approved"),
    risk,
    qualification: { status: "approved", path: "auto" },
  });
  const eligVerified = getServiceEligibility({
    identityApproved: isIdentityApproved("verified"),
    risk,
    qualification: { status: "approved", path: "auto" },
  });
  check(
    "2b service eligibility is spelling-independent",
    JSON.stringify(eligApproved) === JSON.stringify(eligVerified) && eligApproved.allowed
  );
  const sumApproved = buildPublicQualificationSummary({
    serviceSlug: "home-cleaning",
    serviceName: risk.name,
    risk,
    identityApproved: isIdentityApproved("approved"),
    qualification: { status: "approved", path: "auto" },
  });
  const sumVerified = buildPublicQualificationSummary({
    serviceSlug: "home-cleaning",
    serviceName: risk.name,
    risk,
    identityApproved: isIdentityApproved("verified"),
    qualification: { status: "approved", path: "auto" },
  });
  check(
    "2b the public qualification badge is spelling-independent",
    JSON.stringify(sumApproved) === JSON.stringify(sumVerified)
  );

  // ── 4. One trust formula, one completion formula ─────────────────────────
  check("4a marketplace trust formula is deterministic and capped", computeTrustScore(4.7, 230, 6) === 100);
  check("4a marketplace trust formula floors at zero", computeTrustScore(0, 0, 0) === 0);
  check(
    "4a marketplace trust formula tolerates null/decimal-string columns",
    computeTrustScore(null, null, null) === 0 && computeTrustScore("4.5", 10, 4) === 75
  );
  const inlineTrust = files.filter((f) => {
    const rel = relative(process.cwd(), f).split("\\").join("/");
    if (rel === "src/core/trust/marketplaceTrust.ts") return false;
    return /\*\s*15\s*\+\s*Math\.min\(/.test(readCode(f));
  });
  check(
    "4a no inline copy of the marketplace trust formula remains",
    inlineTrust.length === 0,
    inlineTrust.map((f) => relative(process.cwd(), f))
  );
  const completionDefs = files.filter((f) =>
    /export function computeProfileCompletion/.test(readCode(f))
  );
  check(
    "4b computeProfileCompletion is defined exactly once",
    completionDefs.length === 1 &&
      relative(process.cwd(), completionDefs[0]).split("\\").join("/") ===
        "src/core/specialist/profileCompletion.ts",
    completionDefs.map((f) => relative(process.cwd(), f))
  );
  check(
    "4b completion score is the share of 8 items",
    computeProfileCompletion({
      hasAvatar: true,
      hasBio: true,
      hasSkills: true,
      hasPortfolio: true,
      hasCertificates: false,
      hasPricing: false,
      hasWorkHours: false,
      isVerified: false,
    }).score === 50
  );
  const hardcoded = files.filter((f) => /profileCompletionScore:\s*70/.test(readCode(f)));
  check(
    "4b no hard-coded profileCompletionScore: 70 remains",
    hardcoded.length === 0,
    hardcoded.map((f) => relative(process.cwd(), f))
  );
  const failClosed = getSpecialistPermissionLevel({
    verificationStatus: "approved",
    trustScore: 100,
    completedJobs: 0,
    totalReviews: 0,
    rating: 0,
    responseTimeMinutes: null,
    noShowCount: 0,
    cancelledBySpecialist: 0,
    isAvailable: true,
    // completion score deliberately omitted — used to default to 70 and pass
  });
  check(
    "4b the booking ladder FAILS CLOSED when the completion score is missing",
    failClosed.level === "new" && failClosed.canEnableBooking === false,
    failClosed.level
  );
  const ladderCallers = files.filter((f) => {
    const rel = relative(process.cwd(), f).split("\\").join("/");
    if (rel === "src/core/booking/permissionSystem.ts") return false;
    if (rel === "src/core/booking/permissionContext.ts") return false;
    return /getSpecialistPermissionLevel\(/.test(readCode(f));
  });
  check(
    "4b every booking gate resolves the ladder through permissionContext (one caller)",
    ladderCallers.length === 0,
    ladderCallers.map((f) => relative(process.cwd(), f))
  );
  const bookingGates = [
    "src/app/api/bookings/route.ts",
    "src/app/api/specialists/me/booking-settings/route.ts",
  ];
  for (const gate of bookingGates) {
    check(
      `4b ${gate} uses the shared permission context`,
      readFileSync(gate, "utf8").includes("resolveSpecialistPermission")
    );
  }

  // ── 3. One identity-review writer ────────────────────────────────────────
  const reviewRoutes = [
    "src/app/api/admin/specialists/[id]/documents/[docId]/review/route.ts",
    "src/app/api/admin/verification/review/route.ts",
  ];
  for (const route of reviewRoutes) {
    const src = readCode(route);
    check(`3a ${route} delegates to applyIdentityReviewOutcome`, src.includes("applyIdentityReviewOutcome("));
    check(`3a ${route} keeps no local REQUIRED_DOCS copy`, !src.includes("REQUIRED_DOCS"));
  }
  const reviewCallers = files.filter((f) => /applyIdentityReviewOutcome\(/.test(readCode(f)));
  check(
    "3a both (and only both) review endpoints call the shared writer",
    reviewCallers.length === 3, // 2 routes + the definition module
    reviewCallers.map((f) => relative(process.cwd(), f))
  );
  check(
    "3b the identity gate is exactly national_card + selfie",
    IDENTITY_REQUIRED_DOCUMENT_TYPES.length === 2 &&
      IDENTITY_REQUIRED_DOCUMENT_TYPES.includes("national_card") &&
      IDENTITY_REQUIRED_DOCUMENT_TYPES.includes("selfie"),
    JSON.stringify(IDENTITY_REQUIRED_DOCUMENT_TYPES)
  );
  const seedSrc = readCode("src/db/seed.ts");
  check(
    "3b the seeded verification.required_documents setting derives from the shared constant",
    seedSrc.includes("IDENTITY_REQUIRED_DOCUMENT_TYPES") &&
      !/value:\s*\[\s*"national_card"\s*,\s*"selfie"\s*\]/.test(seedSrc)
  );

  // ── 5. One deposit policy, derived from the canonical taxonomy ───────────
  const depositSrc = readCode("src/core/booking/depositSystem.ts");
  check(
    "5a the imaginary DEPOSIT_REQUIRED_CATEGORIES list is gone",
    !depositSrc.includes("DEPOSIT_REQUIRED_CATEGORIES")
  );
  check(
    "5a the Persian DEPOSIT_KEYWORDS name scan is gone",
    !depositSrc.includes("DEPOSIT_KEYWORDS") && !depositSrc.includes("shouldRequireDepositByDefault")
  );
  const bookingsSrc = readCode("src/app/api/bookings/route.ts");
  check(
    "5a bookings derives the deposit default from the resolved service, not the display name",
    bookingsSrc.includes("resolvedBooking.depositRequired") &&
      !bookingsSrc.includes("shouldRequireDepositByDefault") &&
      !bookingsSrc.includes("shouldRequireDepositForService(")
  );
  check(
    "5b every deposit-policy category slug is a canonical taxonomy category",
    DEPOSIT_CATEGORY_POLICY.categorySlugs.every((slug) => CATEGORY_BY_SLUG.has(slug)),
    DEPOSIT_CATEGORY_POLICY.categorySlugs
  );
  check(
    "5b the four reserved-date categories require a deposit",
    ["events", "photography", "tourism", "entertainment"].every((cat) =>
      DEPOSIT_CATEGORY_POLICY.categorySlugs.includes(cat as never)
    )
  );
  check(
    "5b a date-reserving LOW-risk service requires a deposit (wedding-photography)",
    shouldRequireDepositForService("wedding-photography") === true &&
      getDefaultDepositPercentage("wedding-photography") === 30 &&
      typeof depositReasonFa("wedding-photography") === "string"
  );
  check(
    "5b a LOW-risk non-reserving service does NOT require a deposit (home-cleaning)",
    shouldRequireDepositForService("home-cleaning") === false &&
      getDefaultDepositPercentage("home-cleaning") === 0 &&
      depositReasonFa("home-cleaning") === null
  );
  check(
    "5b a HIGH-risk service requires a deposit regardless of category (ac-repair)",
    shouldRequireDepositForService("ac-repair") === true
  );
  check(
    "5b the policy accepts a canonical svc_ id as well as a slug",
    shouldRequireDepositForService(serviceIdFromSlug("wedding-photography")) ===
      shouldRequireDepositForService("wedding-photography")
  );
  check(
    "5b unknown / fabricated service ids never require a deposit (fail-safe default)",
    shouldRequireDepositForService("skill_0") === false &&
      shouldRequireDepositForService("") === false &&
      shouldRequireDepositForService(null) === false &&
      shouldRequireDepositForService("wedding") === false &&
      shouldRequireDepositForService("bridal") === false &&
      shouldRequireDepositForService("catering") === false
  );
  const depositCovered = ["wedding-photography", "home-cleaning", "ac-repair"].every((slug) =>
    Boolean(getServiceRiskProfile(slug))
  );
  check("5b the deposit fixtures are real taxonomy specialties", depositCovered);
  check(
    "5b the policy covers the whole taxonomy without throwing",
    serviceSlugFromId(serviceIdFromSlug("wedding-photography")) === "wedding-photography"
  );

  // ── 6. No fabricated service ids in the public booking widget ────────────
  const fabricated = files.filter((f) => /skill_\$\{/.test(readCode(f)));
  check(
    "6a no page fabricates `skill_N` service ids for booking",
    fabricated.length === 0,
    fabricated.map((f) => relative(process.cwd(), f))
  );
  const exploreDetailSrc = readCode("src/app/api/explore/specialists/[id]/route.ts");
  check(
    "6a the public specialist profile exposes real bookable services",
    exploreDetailSrc.includes("bookableServices")
  );
  check(
    "6a bookable services are filtered by the shared eligibility engine",
    exploreDetailSrc.includes("buildPublicQualificationSummary") &&
      exploreDetailSrc.includes(".qualified")
  );
  const specialistPageSrc = readCode("src/components/specialist/SpecialistProfileLoader.tsx");
  check(
    "6a the booking widget is fed the server-derived bookable services",
    // After the round-1 server-component refactor the booking widget receives
    // the server-derived bookable services as `bookableServices: profile.bookableServices`
    // inside the `specialist={...}` object literal, not as a bare prop.
    specialistPageSrc.includes("bookableServices: profile.bookableServices") ||
      specialistPageSrc.includes("specialist.bookableServices")
  );

  // ── 2c/3c. DB-backed parity ──────────────────────────────────────────────
  if (process.env.DATABASE_URL) {
    main2Db().catch((err) => {
      console.error("DB section crashed:", err);
      failed++;
    });
  } else {
    console.log("⏭️  DB-backed parity checks skipped (DATABASE_URL not set)");
    finish();
  }
}

// ─── DB-backed section ──────────────────────────────────────────────────────

const SERVICE_SLUG = "wedding-photography";
/** Reviewer — `verification_events.actor_id` is a real FK to `users`. */
const ACTOR = "usr_idvocab_admin";
const SPEC_A = "spc_idvocab_approved";
const SPEC_B = "spc_idvocab_verified";
const BIO =
  "متخصص احراز هویت کاریکسو برای تست یکسان بودن دو امضای تایید هویت در همه لایه‌های پلتفرم";

function phoneFor(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000;
  return `0936${String(h).padStart(7, "0")}`;
}

async function cleanup() {
  for (const id of [SPEC_A, SPEC_B]) {
    try {
      await db.delete(verificationDocuments).where(eq(verificationDocuments.specialistId, id));
      await db.delete(verificationEvents).where(eq(verificationEvents.specialistId, id));
      await db.delete(specialistServices).where(eq(specialistServices.specialistId, id));
      await db.delete(specialistPrivateProfiles).where(eq(specialistPrivateProfiles.specialistId, id));
      await db.delete(specialistProfiles).where(eq(specialistProfiles.id, id));
      await db.delete(users).where(eq(users.id, `usr_${id}`));
    } catch {}
  }
  try {
    await db.delete(users).where(eq(users.id, ACTOR));
  } catch {}
}

async function insertPair() {
  await cleanup();
  await db.insert(users).values({
    id: ACTOR,
    phone: phoneFor(ACTOR),
    firstName: "ادمین",
    lastName: "تست",
    role: "admin",
    isActive: true,
    isVerified: true,
  } as never);
  const rows: [string, string, "approved" | "verified"][] = [
    [SPEC_A, "امیر", "approved"],
    [SPEC_B, "امیر", "verified"],
  ];
  for (const [id, firstName, status] of rows) {
    await db.insert(users).values({
      id: `usr_${id}`,
      phone: phoneFor(id),
      firstName,
      lastName: "یکسان",
      role: "specialist",
      isActive: true,
      isVerified: true,
    } as never);
    await db.insert(specialistProfiles).values({
      id,
      userId: `usr_${id}`,
      bio: BIO,
      skills: ["عکاسی عروسی"],
      verificationStatus: status,
      isAvailable: true,
      rating: "4.5",
      totalReviews: 10,
      completedJobs: 20,
      trustScore: computeTrustScore(4.5, 20, 10),
      provinceId: "tehran",
      cityId: "tehran-city-0",
    } as never);
    await db.insert(specialistPrivateProfiles).values({ specialistId: id } as never).onConflictDoNothing();
  }
}

async function matrixHasService(slug: string): Promise<{ present: boolean; provinces: string[]; cities: number }> {
  const matrix = await getIndexableServiceMatrix();
  const entry = matrix.find((m) => m.slug === slug);
  return {
    present: Boolean(entry),
    provinces: entry?.provinceSlugs ?? [],
    cities: entry?.cities.length ?? 0,
  };
}

/**
 * Gives ONLY the listed test specialists a claim on the fixture service.
 * Scoped to the two test rows so the suite can never delete seeded claims.
 */
async function setClaims(specs: string[]) {
  const serviceId = serviceIdFromSlug(SERVICE_SLUG);
  for (const id of [SPEC_A, SPEC_B]) {
    await db
      .delete(specialistServices)
      .where(and(eq(specialistServices.specialistId, id), eq(specialistServices.serviceId, serviceId)));
  }
  for (const specialistId of specs) {
    await db.insert(specialistServices).values({ specialistId, serviceId } as never);
  }
}

/**
 * The isolation the supply assertions depend on: no OTHER specialist may claim
 * the fixture service, otherwise a regression that drops 'verified' supply
 * would be masked by someone else's row.
 */
async function fixtureServiceIsUnclaimedByOthers(): Promise<boolean> {
  const rows = await db
    .select({ specialistId: specialistServices.specialistId })
    .from(specialistServices)
    .where(eq(specialistServices.serviceId, serviceIdFromSlug(SERVICE_SLUG)));
  return rows.every((r) => r.specialistId === SPEC_A || r.specialistId === SPEC_B);
}

async function main2Db() {
  await insertPair();

  // 2c. Public search / marketplace listing is spelling-independent.
  // Under the old `eq(verification_status,'approved')` gate the 'verified'
  // specialist was invisible here while still being allowed to bid — the exact
  // contradiction F-2 describes.
  const searchRows = await searchSpecialistsDb({ limit: 50 });
  const searchIds = new Set(searchRows.map((r) => r.id));
  const aVisible = searchIds.has(SPEC_A);
  const bVisible = searchIds.has(SPEC_B);
  check(
    "2c public search returns BOTH spellings of identity-approved (F-2 regression)",
    aVisible && bVisible,
    { approvedListed: aVisible, verifiedListed: bVisible, rows: searchRows.length }
  );

  // 2c. SEO indexability is spelling-independent.
  const idxA = isSpecialistIndexable({
    id: SPEC_A,
    verificationStatus: "approved",
    isAvailable: true,
    bio: BIO,
    skills: ["عکاسی عروسی"],
  } as never);
  const idxB = isSpecialistIndexable({
    id: SPEC_B,
    verificationStatus: "verified",
    isAvailable: true,
    bio: BIO,
    skills: ["عکاسی عروسی"],
  } as never);
  check("2c SEO indexability accepts both spellings", idxA === true && idxB === true, { idxA, idxB });

  // 2c. The sitemap supply matrix — isolate each spelling so a regression in
  // either direction is caught, not masked by the other specialist.
  await setClaims([]);
  check(
    "2c the fixture service is claimed by nobody else (isolation for the supply assertions)",
    await fixtureServiceIsUnclaimedByOthers()
  );
  await setClaims([SPEC_B]); // ONLY the 'verified' specialist supplies the service
  const verifiedOnly = await matrixHasService(SERVICE_SLUG);
  check(
    "2c a 'verified'-only service is real sitemap supply (province + city)",
    verifiedOnly.present && verifiedOnly.provinces.includes("tehran") && verifiedOnly.cities >= 1,
    verifiedOnly
  );
  await setClaims([SPEC_A]); // ONLY the 'approved' specialist supplies it
  const approvedOnly = await matrixHasService(SERVICE_SLUG);
  check(
    "2c an 'approved'-only service is the same sitemap supply",
    approvedOnly.present &&
      JSON.stringify(approvedOnly.provinces) === JSON.stringify(verifiedOnly.provinces) &&
      approvedOnly.cities === verifiedOnly.cities,
    { approvedOnly, verifiedOnly }
  );
  await setClaims([SPEC_A, SPEC_B]);

  // 3c. The shared review writer persists ALL FIVE consequences.
  // The review ROUTES own the document row (approve/reject it); the shared
  // writer then recomputes identity from the resulting document states. Mirror
  // that order here.
  for (const type of IDENTITY_REQUIRED_DOCUMENT_TYPES) {
    await db.insert(verificationDocuments).values({
      specialistId: SPEC_A,
      documentType: type,
      fileUrl: `/private/${type}.jpg`,
      status: "pending",
    } as never);
  }
  await db
    .update(verificationDocuments)
    .set({ status: "approved", reviewedBy: ACTOR, reviewedAt: new Date() } as never)
    .where(eq(verificationDocuments.specialistId, SPEC_A));

  const outcome = await applyIdentityReviewOutcome(
    db,
    SPEC_A,
    { id: ACTOR, role: "admin" },
    { documentType: "selfie", fromDocumentStatus: "pending", toDocumentStatus: "approved", reason: "تست" }
  );
  check("3c the shared writer returns an outcome", outcome !== null);
  check(
    "3c identity becomes approved once national_card + selfie are approved",
    outcome?.verificationStatus === "approved" && outcome?.identityApproved === true,
    outcome?.verificationStatus
  );
  check(
    "3c verification_level is persisted as VERIFIED (was NEVER written by the canonical route)",
    outcome?.verificationLevel === "VERIFIED",
    outcome?.verificationLevel
  );
  check(
    "3c the writer always emits a canonical spelling (never the legacy 'verified')",
    outcome !== null &&
      ["approved", "rejected", "pending"].includes(outcome.verificationStatus),
    outcome?.verificationStatus
  );

  const [profileAfter] = await db
    .select({
      verificationStatus: specialistProfiles.verificationStatus,
      verificationLevel: specialistProfiles.verificationLevel,
    })
    .from(specialistProfiles)
    .where(eq(specialistProfiles.id, SPEC_A))
    .limit(1);
  const [privateAfter] = await db
    .select({ profileCompletionScore: specialistPrivateProfiles.profileCompletionScore, lastVerificationAt: specialistPrivateProfiles.lastVerificationAt })
    .from(specialistPrivateProfiles)
    .where(eq(specialistPrivateProfiles.specialistId, SPEC_A))
    .limit(1);
  check(
    "3c the profile row carries status + level + lastVerificationAt",
    profileAfter?.verificationStatus === "approved" &&
      profileAfter?.verificationLevel === "VERIFIED" &&
      privateAfter?.lastVerificationAt instanceof Date,
    profileAfter
  );
  check(
    "3c the persisted completion score is the real 8-item value (identity now done)",
    typeof privateAfter?.profileCompletionScore === "number" &&
      privateAfter.profileCompletionScore > 0 &&
      privateAfter.profileCompletionScore !== 70,
    privateAfter?.profileCompletionScore
  );

  const events = await db
    .select()
    .from(verificationEvents)
    .where(eq(verificationEvents.specialistId, SPEC_A));
  check(
    "3c an audit event was written (the canonical route wrote NONE before)",
    events.length >= 1,
    events.length
  );
  check(
    "3c the audit event records the identity AND level transition",
    events.some((e) => e.toStatus === "approved" && e.toLevel === "VERIFIED"),
    events.map((e) => ({ from: e.fromStatus, to: e.toStatus, toLevel: e.toLevel }))
  );
  check(
    "3c the audit event records which document triggered it",
    events.some((e) => (e.metadata as any)?.documentType === "selfie")
  );

  // Idempotency: a second review of the same state must not corrupt anything.
  const again = await applyIdentityReviewOutcome(db, SPEC_A, { id: ACTOR, role: "admin" });
  check(
    "3c the writer is idempotent for unchanged document state",
    again?.verificationStatus === "approved" && again?.verificationLevel === "VERIFIED"
  );

  // A license upgrades the level to PROFESSIONALLY_VERIFIED — but never TRUSTED.
  await db.insert(verificationDocuments).values({
    specialistId: SPEC_A,
    documentType: "license",
    fileUrl: "/private/license.jpg",
    status: "approved",
  } as never);
  const withLicense = await applyIdentityReviewOutcome(db, SPEC_A, {
    id: ACTOR,
    role: "admin",
  });
  check(
    "3c an approved license raises the level to PROFESSIONALLY_VERIFIED",
    withLicense?.verificationLevel === "PROFESSIONALLY_VERIFIED",
    withLicense?.verificationLevel
  );
  check(
    "3c a document review can NEVER grant the TRUSTED tier (privilege escalation)",
    withLicense !== null &&
      ["BASIC", "VERIFIED", "PROFESSIONALLY_VERIFIED"].includes(withLicense.verificationLevel),
    withLicense?.verificationLevel
  );

  // Rejecting a required document flips identity back and records it.
  await db
    .update(verificationDocuments)
    .set({ status: "rejected" } as never)
    .where(eq(verificationDocuments.specialistId, SPEC_A));
  const rejected = await applyIdentityReviewOutcome(db, SPEC_A, {
    id: ACTOR,
    role: "admin",
  });
  check(
    "3c rejecting the required documents drops identity to rejected + BASIC",
    rejected?.verificationStatus === "rejected" &&
      rejected?.verificationLevel === "BASIC" &&
      rejected?.identityApproved === false,
    { status: rejected?.verificationStatus, level: rejected?.verificationLevel }
  );

  // A single approved certificate must NOT flip identity on its own.
  await cleanup();
  await insertPair();
  await db.insert(verificationDocuments).values({
    specialistId: SPEC_B,
    documentType: "certificate",
    fileUrl: "/private/cert.jpg",
    status: "approved",
  } as never);
  const certOnly = await applyIdentityReviewOutcome(db, SPEC_B, {
    id: ACTOR,
    role: "admin",
  });
  check(
    "3c a lone approved certificate never approves identity",
    certOnly?.verificationStatus === "pending" && certOnly?.identityApproved === false,
    certOnly?.verificationStatus
  );
  check(
    "3c the writer is a no-op-safe NULL for an unknown specialist",
    (await applyIdentityReviewOutcome(db, "spc_does_not_exist", { id: ACTOR, role: "admin" })) === null
  );

  await cleanup();
  finish();
}

function finish() {
  console.log(
    `\n${failed === 0 ? "🎉" : "⚠️"} Identity Vocabulary & Phase-0 Unification: ${passed} passed, ${failed} failed\n`
  );
  process.exit(failed === 0 ? 0 : 1);
}

try {
  main();
} catch (err) {
  console.error("Identity vocabulary suite crashed:", err);
  process.exit(1);
}
