// ─── PUBLIC FIXTURE EXCLUSION & PRODUCTION SEED SAFETY ────────────────────
// Fast source/logic regression checks; no production credentials or DB access.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEVELOPMENT_ONLY_REQUEST_IDS,
  DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS,
  DEVELOPMENT_ONLY_USER_IDS,
  isDevelopmentOnlyRequestId,
  isDevelopmentOnlySpecialistId,
  isDevelopmentOnlyUserId,
} from "@/core/dev/testData";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`);
  }
}

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

check("all reserved curated/test specialist IDs are recognized", DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS.every(isDevelopmentOnlySpecialistId));
check("future *_dev specialist IDs are recognized", isDevelopmentOnlySpecialistId("spc_future_dev"));
check("normal specialist IDs are not classified as fixtures", !isDevelopmentOnlySpecialistId("spc_9a0d7f1c"));
check("all test user IDs are recognized", DEVELOPMENT_ONLY_USER_IDS.every(isDevelopmentOnlyUserId));
check("the demo request ID is recognized", DEVELOPMENT_ONLY_REQUEST_IDS.every(isDevelopmentOnlyRequestId));

const search = source("src/services/search/specialistSearch.ts");
const exploreSpecialists = source("src/app/api/explore/specialists/route.ts");
const specialists = source("src/app/api/specialists/route.ts");
const publicProfile = source("src/app/api/explore/specialists/[id]/route.ts");
const requestList = source("src/app/api/explore/requests/route.ts");
const requestDetail = source("src/app/api/explore/requests/[id]/route.ts");
const requestCategories = source("src/app/api/explore/categories/route.ts");

check("shared public specialist predicate has demo exclusions", /DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS/.test(search) && /PUBLIC_SPECIALIST_CONDITIONS/.test(search));
check("explore specialist API uses shared active/verified/demo predicate", /PUBLIC_SPECIALIST_CONDITIONS/.test(exploreSpecialists));
check("general specialist API excludes demo IDs", /DEVELOPMENT_ONLY_SPECIALIST_CONDITIONS/.test(specialists));
check("public profile fetcher gates on active/verified/available and demo IDs", /PUBLIC_SPECIALIST_CONDITIONS/.test(publicProfile) && /\.where\(and\(eq\(specialistProfiles.id, id\), \.\.\.PUBLIC_SPECIALIST_CONDITIONS/.test(publicProfile));
// 0107 hardcodes the reserved demo-profile exclusions inside the listing view,
// because an unauthenticated connection reaches a specialist's name only
// through that view. The SQL list must stay in lockstep with the TypeScript
// constant: a newly reserved demo ID missing from the view would become
// publicly readable, and a stale extra would silently hide a real specialist.
// The `*_dev` suffix rule is asserted separately so future test-account
// profiles are covered before they are ever enumerated.
const listingView = source("drizzle/0107_users_public_listing_visibility.sql");
const viewDemoExclusions = [...listingView.matchAll(/'(spc_[a-z0-9_]+)'/g)].map((m) => m[1]);
check("listing view excludes exactly the reserved demo specialist IDs",
  viewDemoExclusions.length === DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS.length &&
  DEVELOPMENT_ONLY_SPECIALIST_PROFILE_IDS.every((id) => viewDemoExclusions.includes(id)));
check("listing view blocks future *_dev specialist IDs by pattern",
  /sp\.id !~ '\^spc_\.\*_dev\$'/.test(listingView));
check("listing view exposes only the five public account columns",
  /SELECT u\.id AS user_id, u\.first_name, u\.last_name, u\.avatar_url, u\.is_active/.test(listingView) &&
  !/\b(u\.phone|u\.email|u\.last_login_at)\b/.test(listingView));

const requestRls = source("drizzle/0088_request_booking_support_runtime_rls.sql");
check("public request list uses the safe marketplace projection and excludes demo IDs", /\.from\(marketplaceRequests\)/.test(requestList) && /DEVELOPMENT_ONLY_REQUEST_IDS/.test(requestList) && /r\.id <> 'req_001'/.test(requestRls) && /'usr_customer_dev'/.test(requestRls));
check("public request detail uses the safe marketplace projection and excludes demo IDs", /\.from\(marketplaceRequests\)/.test(requestDetail) && /DEVELOPMENT_ONLY_REQUEST_IDS/.test(requestDetail) && /r\.id <> 'req_001'/.test(requestRls) && /'usr_customer_dev'/.test(requestRls));
check("category counts exclude demo requests", /DEVELOPMENT_ONLY_REQUEST_IDS/.test(requestCategories) && /DEVELOPMENT_ONLY_USER_IDS/.test(requestCategories));

const seed = source("src/db/seed-db.ts");
check("deployed/production seed refuses before any write", seed.indexOf("throw new Error(\"The seed is only available in a local development checkout\")") >= 0 && seed.indexOf("throw new Error(\"The seed is only available in a local development checkout\")") < seed.indexOf("await db.insert(provinces)"));
check("seed never creates login-capable accounts (no users/profiles/requests/grants inserted)", !/db\s*\.\s*insert\s*\(\s*(users|specialistProfiles|specialistServices|clientProfiles|requests|bookings|userGrants|staffGrants|roleGrants|userRoleGrants)/.test(seed) && !/rolePermissions[^\n]*userId/.test(seed));

const notifications = source("src/app/api/staff/notifications/route.ts");
check("staff notifications no longer bootstrap fixture rows", !/bootstrapIfEmpty|db\.insert\(staffNotifications\)/.test(notifications));
check("legacy demo notifications are filtered from reads and counts", /LEGACY_DEMO_NOTIFICATION_BODIES/.test(notifications) && /nonDemoNotificationFilter/.test(notifications));

const featured = source("src/components/landing/InteractiveBentoShowcase.tsx");
const estimate = source("src/components/landing/InstantPriceEstimator.tsx");
const trust = source("src/components/landing/TrustStatsBento.tsx");
const activity = source("src/components/landing/LiveCommunityFeed.tsx");
const moderator = source("src/app/moderator/(panel)/page.tsx");
const superAdmin = source("src/app/super-admin/(panel)/page.tsx");
const staffUsersApi = source("src/app/api/admin/system-users/route.ts");
const auditSql = source("scripts/audit-demo-fixtures.sql");
const agentCore = source("src/core/agent/KarixoAgentCore.ts");
const realAgent = source("src/core/agent/realAiAgent.ts");
const aiPricing = source("src/core/services/aiService.ts");
const servicePage = source("src/app/services/[slug]/page.tsx");
const specialistProfileUi = source("src/components/specialist/SpecialistProfileInteractive.tsx");
const agentLogsApi = source("src/app/api/agent/logs/route.ts");
const agentAdminUi = source("src/app/admin/(panel)/agent/page.tsx");

check("homepage specialist showcase has no fabricated fallback records", !/DEFAULT_FEATURED|spc_00[1-9]|4\.8|totalReviews \|\|/.test(featured));
check("homepage estimate has no hand-authored price/accuracy benchmarks", !/CATEGORY_PRICE_RANGES|baseMin|avgOffers|۹۴٪|94%/.test(estimate));
check("homepage trust block has no fabricated counters", !/CountUp|1,250|2,140|96%|۳۴۰/.test(trust));
check("fake live activity feed renders no fabricated events", !/TXN-|پروژه با مبلغ|مشتری از پروژه|crypto\.random/.test(activity));
check("moderator dashboard no longer contains example accounts/reports", !/سارا احمدی|بهرام نوری|spc_004|rep_1/.test(moderator));
check("super-admin dashboard no longer reports synthetic security events", !/91\.98\.44\.12|securityEvents|امروز، ساعت/.test(superAdmin));
check("system-user API no longer bootstraps demo staff and filters legacy demo phones", !/bootstrapStaffIfEmpty/.test(staffUsersApi) && /notInArray\(systemUsers\.phone, \[\.\.\.LEGACY_DEMO_STAFF_PHONES\]\)/.test(staffUsersApi));
check("production data audit is transaction-read-only, covers linked financial/activity rows and has no DML", /BEGIN TRANSACTION READ ONLY/i.test(auditSql) && /ROLLBACK/i.test(auditSql) && /related_payments/.test(auditSql) && /related_transactions/.test(auditSql) && /related_escrows/.test(auditSql) && /related_bookings/.test(auditSql) && /related_messages/.test(auditSql) && /related_user_activity/.test(auditSql) && !/\b(?:INSERT INTO|UPDATE\s+\w+|DELETE FROM|TRUNCATE|DROP TABLE)\b/i.test(auditSql));
check("conversational search uses the public verified/active/demo exclusion", /PUBLIC_SPECIALIST_CONDITIONS/.test(agentCore) && !/رضایت ۹۵٪\+/.test(agentCore) && !/rating: Number\(r\.profile\.rating\) \|\| 4\.8/.test(agentCore));
check("AI search tool filters public eligibility and has no fabricated rating fallback", /PUBLIC_SPECIALIST_CONDITIONS/.test(realAgent) && !/rating: Number\(r\.profile\.rating\) \|\| 4\.8/.test(realAgent));
check("AI pricing returns unavailable rather than hand-authored price ranges", !/baseMin|estimatedMinToman|confidence: 0\.88|mean transaction/.test(aiPricing));
// Since migration 0099 the page reads the public CATALOG from the DB
// (categories/services only, via @/db/catalog) — that is not PII and is
// allowed. What this gate still forbids: direct imports of the table schema,
// any reference to request/specialist/user/booking/notification rows, and the
// legacy related* row emitters — no personal data may ever render here.
check("public service category page emits no requests or specialist records",
  !/from\s+["']@\/db\/schema["']/.test(servicePage)
    && !/\b(?:specialistProfiles|specialistServices|serviceBookingConfigs|clientProfiles|notifications|requests)\b/.test(servicePage)
    && !/relatedRequestRows|relatedSpecialistRows/.test(servicePage));
check("public profile UI never fills missing review/experience/response data with example figures", !/\?\? 4\.8|\?\? 3\)|\?\? 15\)/.test(specialistProfileUi));
check("AI support has no hard-coded numeric price ranges or invented scale claims", !/priceEstimateText|۴۰۰,۰۰۰|۷۵۰,۰۰۰|۱,۲۰۰,۰۰۰|بیش از ۱۰۰۰\+/.test(agentCore));
check("agent confidence is not represented as an uncalibrated percentage", /avgConfidence: null/.test(agentLogsApi) && /confidenceScore: null/.test(agentLogsApi) && !/avgConfidence: 95|avgConfidence: 90|LIVE AUTONOMOUS AGENT/.test(agentAdminUi));

console.log(`\n📊 Public fixture exclusion: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
