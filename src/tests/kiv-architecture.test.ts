import {
  KIV_CASE_STATUSES,
  KIV_REQUIRED_CONSENT_PURPOSES,
  assertKivCaseTransition,
  canTransitionKivCase,
  dispositionForAutomatedRun,
  isCompleteKivConsent,
  isTerminalKivCaseStatus,
  statusForHumanDecision,
} from "@/core/kiv/domain";
import { isKivCaptureEnabled, isKivCaseManagementEnabled } from "@/core/kiv/config";
import { validateKivDatabaseEnvironment } from "@/core/kiv/database";
import { issueKivChallenge, verifyKivChallengeNonce } from "@/core/kiv/challenge";
import {
  compareNationalCodeCandidates,
  hasValidIranianNationalCodeChecksum,
  normalizeIranianNationalCode,
} from "@/core/kiv/national-code";
import { existsSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`, extra ?? "");
  }
}
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

check("KIV has a dedicated, finite state vocabulary", KIV_CASE_STATUSES.length === 8);
check("capture may move into processing", canTransitionKivCase("capture_pending", "processing"));
check("completed decisions are terminal", isTerminalKivCaseStatus("approved") && !canTransitionKivCase("approved", "capture_pending"));
check("invalid state transition is rejected", throws(() => assertKivCaseTransition("rejected", "approved")));
check("poor capture requests retry rather than approval", dispositionForAutomatedRun({ captureQuality: "unacceptable" }) === "retry_required");
check("apparently acceptable model output still requires a human", dispositionForAutomatedRun({ captureQuality: "acceptable" }) === "review_required");
check("engine failure cannot approve or reject", dispositionForAutomatedRun({ captureQuality: "acceptable", engineFailed: true }) === "review_required");
check("consent requires explicit acceptance and every declared purpose", isCompleteKivConsent(true, KIV_REQUIRED_CONSENT_PURPOSES));
check("partial purpose consent is refused", !isCompleteKivConsent(true, KIV_REQUIRED_CONSENT_PURPOSES.slice(0, 2)));
check("missing acceptance is refused", !isCompleteKivConsent(false, KIV_REQUIRED_CONSENT_PURPOSES));
check("KIV mutating route accepts exact same-origin browser requests", isSameOriginKivMutation(new NextRequest("https://karixo.test/api", { headers: { origin: "https://karixo.test", "sec-fetch-site": "same-origin" } })));
check("KIV mutating route rejects missing Origin", !isSameOriginKivMutation(new NextRequest("https://karixo.test/api")));
check("KIV mutating route rejects cross-origin requests", !isSameOriginKivMutation(new NextRequest("https://karixo.test/api", { headers: { origin: "https://evil.test", "sec-fetch-site": "cross-site" } })));
const savedWebOrigin = process.env.WEB_AUTHN_ORIGIN;
try {
  process.env.WEB_AUTHN_ORIGIN = "https://fixture.invalid";
  check("behind ingress, configured browser origin wins over the internal listener", isSameOriginKivMutation(new NextRequest("http://internal.test:8080/api", {headers:{origin:"https://fixture.invalid","sec-fetch-site":"same-origin"}})));
  check("a forged forwarded host cannot enable another origin", !isSameOriginKivMutation(new NextRequest("http://internal.test:8080/api", {headers:{origin:"https://another.invalid","x-forwarded-host":"another.invalid"}})));
} finally {
  if (savedWebOrigin === undefined) delete process.env.WEB_AUTHN_ORIGIN;
  else process.env.WEB_AUTHN_ORIGIN = savedWebOrigin;
}
check("Persian and Arabic national-code digits normalize without losing zeroes", normalizeIranianNationalCode("٠١۲۳۴۵۶۷۸۹") === "0123456789");
check("national-code checksum catches malformed values", hasValidIranianNationalCodeChecksum("1234567891") && !hasValidIranianNationalCodeChecksum("1234567890"));
check("repeated national-code digits are not accepted as valid", !hasValidIranianNationalCodeChecksum("1111111111"));
check("OCR candidate match is a categorical signal", compareNationalCodeCandidates({ claimedCode: "۱۲۳۴۵۶۷۸۹۱", extractedCandidates: ["1234567891"] }) === "match");
check("OCR mismatch does not become an automatic rejection", compareNationalCodeCandidates({ claimedCode: "1234567891", extractedCandidates: ["9876543210"] }) === "mismatch");
check("ambiguous OCR output is not forced to a match", compareNationalCodeCandidates({ claimedCode: "1234567891", extractedCandidates: ["1234567891", "9876543210"] }) === "ambiguous");
const privateKivDbConfig = {
  KIV_APP_SELF_HOSTED: "true",
  KIV_DATABASE_SELF_HOSTED: "true",
  KIV_DATABASE_URL: "postgresql://kiv_app:local-only@kiv-db:5432/kiv?sslmode=verify-full",
  KIV_RATE_LIMIT_HMAC_SECRET: "a".repeat(64),
};
check("KIV database config accepts private internal Postgres with TLS", validateKivDatabaseEnvironment(privateKivDbConfig).hostname === "kiv-db");
check("KIV database config rejects hosted public database endpoints", throws(() => validateKivDatabaseEnvironment({ ...privateKivDbConfig, KIV_DATABASE_URL: "postgresql://u:p@db.example.supabase.co:5432/kiv?sslmode=verify-full" })));
check("KIV database config rejects reuse of the app database", throws(() => validateKivDatabaseEnvironment({ ...privateKivDbConfig, DATABASE_URL: "postgresql://app:secret@kiv-db:5432/kiv?sslmode=verify-full" })));
check("KIV database config rejects same database name hidden behind a host alias", throws(() => validateKivDatabaseEnvironment({ ...privateKivDbConfig, DATABASE_URL: "postgresql://app:secret@localhost:5432/kiv?sslmode=verify-full" })));
check("KIV database config accepts a separate database on the same private cluster", validateKivDatabaseEnvironment({ ...privateKivDbConfig, DATABASE_URL: "postgresql://app:secret@kiv-db:5432/app?sslmode=verify-full" }).pathname === "/kiv");
check("KIV database config rejects serverless runtimes", throws(() => validateKivDatabaseEnvironment({ ...privateKivDbConfig, AWS_LAMBDA_FUNCTION_NAME: "fixture-lambda" })));
check("KIV management is disabled without explicit server configuration", !isKivCaseManagementEnabled({}));
check("KIV management requires private DB, policy and consent versions", !isKivCaseManagementEnabled({ ...privateKivDbConfig, KIV_CASES_ENABLED: "true", KIV_POLICY_VERSION: "v1" }));
check("KIV policy versions reject oversized or unsafe labels", !isKivCaseManagementEnabled({ ...privateKivDbConfig, KIV_CASES_ENABLED: "true", KIV_POLICY_VERSION: "x".repeat(41), KIV_CONSENT_VERSION: "v1" }));
const kivEnabledConfig = { ...privateKivDbConfig, KIV_CASES_ENABLED: "true", KIV_POLICY_VERSION: "v1", KIV_CONSENT_VERSION: "v1" };
check("KIV management enables only with local DB and all required versions", isKivCaseManagementEnabled(kivEnabledConfig));
check("KIV capture also requires a versioned bounded retention policy", !isKivCaptureEnabled({ ...kivEnabledConfig, KIV_CAPTURE_ENABLED: "true" }));
check("KIV retention rejects non-decimal or excessive settings", !isKivCaptureEnabled({ ...kivEnabledConfig, KIV_CAPTURE_ENABLED: "true", KIV_RETENTION_POLICY_VERSION: "retention-v1", KIV_ARTIFACT_RETENTION_DAYS: "0x1e" }));
check("KIV capture is separately opt-in after retention is configured", isKivCaptureEnabled({ ...kivEnabledConfig, KIV_CAPTURE_ENABLED: "true", KIV_RETENTION_POLICY_VERSION: "retention-v1", KIV_ARTIFACT_RETENTION_DAYS: "30" }));
const challenge = issueKivChallenge({ kind: "hand_gesture", attemptNumber: 1, now: new Date("2026-11-06T12:00:00Z") });
check("challenge nonce is cryptographically random and stored by digest", challenge.nonce.length === 43 && verifyKivChallengeNonce(challenge.nonce, challenge.nonceSha256));
check("hand challenge sequence has three distinct actions", challenge.actions.length === 3 && new Set(challenge.actions).size === 3);
check("challenge has a bounded 90-second lifetime", challenge.expiresAt.getTime() - challenge.issuedAt.getTime() === 90_000);
const wrongNonce = `${challenge.nonce[0] === "A" ? "B" : "A"}${challenge.nonce.slice(1)}`;
check("wrong challenge nonce does not verify", !verifyKivChallengeNonce(wrongNonce, challenge.nonceSha256));
check("challenge lifetime outside bounded policy is rejected", throws(() => issueKivChallenge({ kind: "liveness", attemptNumber: 1, ttlSeconds: 121 })));
check("human decision requires a reviewer", throws(() => statusForHumanDecision({ decision: "approve", actorId: "", rationaleCode: "approved_after_review", requiredArtifactsPresent: true })));
check("human decision requires a rationale", throws(() => statusForHumanDecision({ decision: "reject", actorId: "staff-1", rationaleCode: "", requiredArtifactsPresent: true })));
check("approval requires required artifacts", throws(() => statusForHumanDecision({ decision: "approve", actorId: "staff-1", rationaleCode: "verified", requiredArtifactsPresent: false })));
check("human decision maps to approved only with explicit evidence", statusForHumanDecision({ decision: "approve", actorId: "staff-1", rationaleCode: "verified", requiredArtifactsPresent: true }) === "approved");

const root = process.cwd();
const migrationPath = "drizzle/pending/0050_kiv_foundation.sql";
const rollbackPath = "drizzle/pending/0050_kiv_foundation.down.sql";
check("pending forward migration exists", existsSync(join(root, migrationPath)));
check("safe rollback exists", existsSync(join(root, rollbackPath)));
const migration = readFileSync(join(root, migrationPath), "utf8");
const rollback = readFileSync(join(root, rollbackPath), "utf8");
const journal = readFileSync(join(root, "drizzle/meta/_journal.json"), "utf8");
const intakeRoute = readFileSync(join(root, "src/app/api/specialists/me/identity-cases/route.ts"), "utf8");
const challengeRoute = readFileSync(join(root, "src/app/api/specialists/me/identity-cases/[caseId]/challenge/route.ts"), "utf8");
const caseRoute = readFileSync(join(root, "src/app/api/specialists/me/identity-cases/[caseId]/route.ts"), "utf8");
const artifactRoute = readFileSync(join(root, "src/app/api/specialists/me/identity-cases/[caseId]/artifacts/route.ts"), "utf8");
const kivRepository = readFileSync(join(root, "src/core/kiv/repository.ts"), "utf8");
check("pending KIV migration is not auto-applied by deploy runner", !journal.includes("0043_kiv_foundation"));
check("KIV repository uses a dedicated local database, not the application pool", kivRepository.includes("getKivPool()") && !kivRepository.includes("@/db"));
check("isolated KIV migration has no cross-database user/profile foreign keys", !/REFERENCES\s+(users|specialist_profiles)\b/i.test(migration));
check("KIV rate limiting HMACs identifiers and uses the isolated database", readFileSync(join(root, "src/core/kiv/rate-limit.ts"), "utf8").includes("createHmac") && !readFileSync(join(root, "src/core/kiv/rate-limit.ts"), "utf8").includes("@/db"));
check("KIV isolated DB provisions its own rate-limit buckets", migration.includes("CREATE TABLE kiv_rate_limit_buckets") && rollback.includes("DROP TABLE kiv_rate_limit_buckets"));
check("KIV artifacts store object keys, not public URLs", migration.includes("object_key text NOT NULL UNIQUE") && !migration.includes("public_url"));
check("KIV foreign-key columns have leading-column support indexes", ["kiv_access_events_artifact_id", "kiv_decisions_engine_run_id", "kiv_outbox_artifact_id", "kiv_outbox_case_id"].every((indexName) => migration.includes(`CREATE INDEX ${indexName}`)));
check("database enforces state transitions and immutable case identity", migration.includes("kiv_guard_case_status_transition") && migration.includes("NEW.policy_version IS DISTINCT FROM OLD.policy_version"));
check("async processing uses a transactional outbox without biometric payloads", migration.includes("CREATE TABLE kiv_outbox") && migration.includes("artifact_processing_requested") && migration.includes("never document bytes, OCR text"));
check("consent database constraint prevents unconsented extra purposes", migration.includes("purposes <@ ARRAY"));
check("KIV runs record 1:1 face match and no 1:N engine", migration.includes("'face_match_1_to_1'") && !migration.includes("face_match_1_to_n"));
check("rollback refuses to destroy populated KIV evidence", rollback.includes("KIV rollback refused") && rollback.includes("kiv_artifacts"));
check("case intake is opt-in, consent-gated and rate-limited", intakeRoute.includes("isKivCaseManagementEnabled()") && intakeRoute.includes("consentAccepted: z.literal(true)") && intakeRoute.includes("enforceKivRateLimit"));
check("case intake does not accept client file payloads", !intakeRoute.includes("formData()") && !intakeRoute.includes("fileUrl"));
check("challenge route requires capture enablement, owner scope and local rate limits", challengeRoute.includes("isKivCaptureEnabled()") && challengeRoute.includes("requireCapability") && challengeRoute.includes("enforceKivRateLimit"));
check("challenge issuance requires unwithdrawn consent and locks the case", kivRepository.includes("withdrawn_at IS NULL") && kivRepository.includes("FOR UPDATE"));
check("challenge replacement is consumed before a new nonce is issued", kivRepository.includes("SET consumed_at = now()") && kivRepository.includes("nonce_sha256"));
check("challenge consumption is atomic, time-bounded and owner-scoped", kivRepository.includes("challenge.consumed_at IS NULL") && kivRepository.includes("challenge.expires_at > now()") && kivRepository.includes("case_record.specialist_id = $3"));
check("consent withdrawal is owner-gated and rate-limited", caseRoute.includes("export async function DELETE") && caseRoute.includes("requireCaseOwner") && caseRoute.includes("enforceKivRateLimit"));
check("consent withdrawal cancels work and enqueues retention cleanup", kivRepository.includes("consent_withdrawn") && kivRepository.includes("retention_delete_requested"));
check("artifact upload is disabled on serverless and requires encrypted local storage", artifactRoute.includes("resolveKivLocalStorageConfig()") && artifactRoute.includes("writeEncryptedKivArtifact") && !artifactRoute.includes("storageService"));
check("artifact metadata transaction uses the isolated KIV pool", artifactRoute.includes("getKivPool().connect()") && !artifactRoute.includes("@/db"));
check("artifact MIME is sniffed from bytes rather than trusted from the browser", artifactRoute.includes("sniffMime(plaintext)") && !artifactRoute.includes("file.type"));
check("artifact upload preflights ownership before bounded multipart parsing", artifactRoute.indexOf("checkKivArtifactUploadEligibility") < artifactRoute.indexOf("parseKivMultipart(req)") && !artifactRoute.includes("req.formData()"));
check("artifact route rejects oversized declared bodies before bounded parsing", artifactRoute.indexOf("content-length") < artifactRoute.indexOf("parseKivMultipart(req)") && artifactRoute.includes("MAX_KIV_MULTIPART_BYTES"));

console.log(`\nKIV architecture checks: ${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
