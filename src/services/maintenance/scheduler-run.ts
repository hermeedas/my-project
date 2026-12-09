// ─── SCHEDULED JOB ORCHESTRATOR (P2) ─────────────────────────────────────
// Platform-agnostic: the executors call into this module
// and the background worker (karixo-maintenance-worker) are thin wrappers
// around this module, and the test suite drives it directly.
//
// Rules (from the P2 plan):
//   - Jobs run sequentially; one job failing must NOT kill the batch — the
//     error is recorded and the next scheduled tick retries (fail-closed,
//     never partial harm: every underlying service is idempotent).
//   - Every run is recorded in `scheduled_runs` for observability (job name,
//     trigger, timings, processed count, error).
//   - Bounded batches keep each scheduled tick well inside a scheduler's time
//     window; the heavy cleanup pass runs in the background worker (15 min).
//   - The orchestrator accepts no user input and performs no authorization
//     itself — the platform (scheduled/background invocation) or the admin
//     route gate (requireStaffAccess) is the entry point.

import { safeServiceErrorCode } from "@/core/observability/error-code";
import { db } from "@/db";
import type { MaintenanceConnection, MaintenanceTransaction } from "@/db/maintenance-connection";
import { sql } from "drizzle-orm";
import { managedTargetQuery, parseManagedTargetId } from "../../../scripts/managed-target.mjs";
import { scheduledRuns } from "@/db/schema";
import { autoReleaseExpiredConfirmations } from "@/core/booking/autoRelease";
import { expireStaleRequests } from "@/services/maintenance/request-expiry-service";
import { runFullCleanup } from "@/services/maintenance/cleanup-service";
import { cleanupExpiredOtpChallenges } from "@/services/otp/otp-challenge-service";
import { purgeExpiredSlotReservations } from "@/core/booking/slotReservation";

// ── Job registry ───────────────────────────────────────────────────────────

export const HOURLY_JOBS = ["auto_release", "otp_challenge_cleanup", "slot_reservation_cleanup"] as const;
export const DAILY_JOBS = ["request_expiry", "retention_cleanup"] as const;
export const HEAVY_JOBS = ["retention_cleanup_heavy"] as const;

export type ScheduledJobName =
  | (typeof HOURLY_JOBS)[number]
  | (typeof DAILY_JOBS)[number]
  | (typeof HEAVY_JOBS)[number];

// Bounded batch sizes: small on the scheduled tick (< 30 s), larger in the
// 15-minute background worker (still resumable via the same WHERE predicates).
const DAILY_CLEANUP_LIMIT = 200;
const OTP_CLEANUP_LIMIT = 500;
const HEAVY_CLEANUP_LIMIT = 5000;
const SLOT_RESERVATION_CLEANUP_LIMIT = 500;

interface JobOutcome {
  processed: number;
  error?: string;
}

async function runRetention(limit: number, conn: MaintenanceConnection): Promise<JobOutcome> {
  const results = await runFullCleanup(limit, conn);
  const failures = results.filter((row) => row.deletedCount < 0).length;
  return {
    processed: results.reduce((count, row) => count + Math.max(row.deletedCount, 0), 0),
    error: failures ? `Retention failed (${failures} subtask(s))` : undefined,
  };
}

const JOB_RUNNERS: Record<ScheduledJobName, (conn: MaintenanceConnection, callerOwnsTransaction?: boolean) => Promise<JobOutcome>> = {
  auto_release: async (conn, bound) => ({
    processed: (await autoReleaseExpiredConfirmations(conn, bound)).processed,
  }),
  otp_challenge_cleanup: async (conn) => ({
    processed: await cleanupExpiredOtpChallenges(OTP_CLEANUP_LIMIT, conn),
  }),
  slot_reservation_cleanup: async (conn) => ({
    processed: await purgeExpiredSlotReservations(SLOT_RESERVATION_CLEANUP_LIMIT, conn),
  }),
  request_expiry: async (conn, bound) => ({
    processed: (await expireStaleRequests(conn, bound)).expiredCount,
  }),
  retention_cleanup: (conn) => runRetention(DAILY_CLEANUP_LIMIT, conn),
  retention_cleanup_heavy: (conn) => runRetention(HEAVY_CLEANUP_LIMIT, conn),
};

// ── Run records & observability ────────────────────────────────────────────

export interface JobRunRecord {
  job: ScheduledJobName;
  ok: boolean;
  processed: number;
  error?: string;
  durationMs: number;
}

export interface SchedulerRunSummary {
  startedAt: string;
  finishedAt: string;
  jobs: JobRunRecord[];
  failed: number;
}

async function recordScheduledRun(
  job: ScheduledJobName,
  trigger: string,
  startedAt: Date,
  record: JobRunRecord,
  tx?: MaintenanceTransaction
): Promise<void> {
  const conn = tx ?? db;
  try {
    await conn.insert(scheduledRuns).values({
      jobName: job,
      trigger,
      startedAt,
      finishedAt: new Date(),
      success: record.ok,
      processedCount: record.processed,
      errorMessage: record.error ?? null,
    });
  } catch (err) {
    if (tx) throw err; // do not commit managed mutations without their run record
    console.error(`[scheduler-run] failed to record run for ${job}`, { code: safeServiceErrorCode(err) });
  }
}

// ── Public API ─────────────────────────────────────────────────────────────

export async function runScheduledJobs(
  names: readonly ScheduledJobName[],
  trigger = "scheduled"
): Promise<SchedulerRunSummary> {
  return executeScheduledJobs(names, trigger);
}

async function executeScheduledJobs(
  names: readonly ScheduledJobName[],
  trigger: string,
  tx?: MaintenanceTransaction,
): Promise<SchedulerRunSummary> {
  const startedAt = new Date();
  const jobs: JobRunRecord[] = [];

  for (const job of names) {
    const jobStartedAt = new Date();
    const record: JobRunRecord = { job, ok: true, processed: 0, durationMs: 0 };
    try {
      // A failed job rolls back to its savepoint; healthy siblings can finish.
      const outcome = tx ? await tx.transaction(JOB_RUNNERS[job]) : await JOB_RUNNERS[job](db);
      record.processed = outcome.processed;
      if (outcome.error) {
        record.ok = false;
        record.error = outcome.error;
      }
    } catch (err) {
      record.ok = false;
      record.error = `Job failed (code=${safeServiceErrorCode(err)})`;
    }
    record.durationMs = Date.now() - jobStartedAt.getTime();
    jobs.push(record);
    await recordScheduledRun(job, trigger, jobStartedAt, record, tx);
  }

  return {
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    jobs,
    failed: jobs.filter((j) => !j.ok).length,
  };
}

/** Called only on the pinned queue transaction; effects and audit commit with its receipt. */
export async function runQueuedMaintenance(name: string, conn: MaintenanceConnection) {
  if (!Object.hasOwn(JOB_RUNNERS, name)) throw Object.assign(new Error("Unknown maintenance job"), { code: "UNKNOWN_JOB" });
  const job = name as ScheduledJobName;
  const startedAt = new Date();
  const result = await JOB_RUNNERS[job](conn, true);
  if (result.error) throw Object.assign(new Error("Maintenance step failed"), { code: "MAINTENANCE_INCOMPLETE" });
  await conn.insert(scheduledRuns).values({ jobName: job, trigger: "worker", startedAt,
    finishedAt: new Date(), success: true, processedCount: result.processed });
}

/** Hourly tick: auto-release + OTP challenge cleanup + slot lease purge (P8). */
export async function runHourlyJobs(): Promise<SchedulerRunSummary> {
  return runScheduledJobs(HOURLY_JOBS);
}

/** Daily tick: request expiry + bounded retention cleanup. */
export async function runDailyJobs(): Promise<SchedulerRunSummary> {
  return runScheduledJobs(DAILY_JOBS);
}

/** Heavy cleanup pass, executed inside the background worker (15 min). */
export async function runHeavyCleanup(): Promise<SchedulerRunSummary> {
  return runScheduledJobs(HEAVY_JOBS, "worker");
}

const retentionRelations = [
  "public.sessions", "public.notifications", "public.user_activity_logs", "public.admin_activity_logs",
  "public.agent_audit_logs", "public.otp_challenges",
] as const;
const managedJobs = {
  hourly: { jobs: HOURLY_JOBS, relations: ["public.bookings", "public.booking_events", "public.system_settings", "public.otp_challenges", "public.slot_reservations"] },
  daily: { jobs: DAILY_JOBS, relations: ["public.requests", "public.offers", "public.payments", "public.disputes", ...retentionRelations] },
  heavy: { jobs: HEAVY_JOBS, relations: retentionRelations },
} as const;

type ManagedMaintenanceResult = { status: "ran"; summary: SchedulerRunSummary } |
  { status: "busy" } | { status: "schema_missing"; missing: string[] } | { status: "target_unverified" };

/** All writes, run records and advisory locks share a single DB transaction. */
export async function runManagedMaintenance(
  kind: keyof typeof managedJobs,
  connection: { database: typeof db; targetId: string; databaseName: string; role: string },
): Promise<ManagedMaintenanceResult> {
  const targetId = parseManagedTargetId(connection.targetId);
  if (!targetId) return { status: "target_unverified" };
  return connection.database.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL search_path TO pg_catalog, public, pg_temp`);
    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '15s'`);
    const { rows: [lock] } = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtext('karixo_managed_maintenance')) AS acquired`,
    );
    if (!lock.acquired) return { status: "busy" };
    const { rows: [migrationLock] } = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock_shared(hashtext('karixo_managed_migrate')) AS acquired`,
    );
    if (!migrationLock.acquired) return { status: "busy" };

    // Drizzle accepts bound values and exposes the same pinned client for the
    // transaction. Use a savepoint so missing proof cannot poison the txn.
    const query = managedTargetQuery(targetId, connection.databaseName, connection.role);
    try {
      // Only fixed SQL fragments are raw; parameter values stay bound.
      const statement = sql.fromList(query.text.split(/(\$[123])/).map((chunk) =>
        /^\$[123]$/.test(chunk) ? sql.param(query.values[Number(chunk[1]) - 1]) : sql.raw(chunk)));
      const proof = await tx.transaction((check) => check.execute<{ matched: boolean }>(statement));
      if (proof.rows[0]?.matched !== true) return { status: "target_unverified" };
    } catch {
      return { status: "target_unverified" };
    }

    const config = managedJobs[kind];
    const relations = [...config.relations, "public.scheduled_runs"];
    const { rows } = await tx.execute<{ name: string }>(sql`
      SELECT name FROM jsonb_array_elements_text(${JSON.stringify(relations)}::jsonb) AS required(name)
      WHERE to_regclass(name) IS NULL ORDER BY name
    `);
    if (rows.length) return { status: "schema_missing", missing: rows.map(({ name }) => name) };
    return { status: "ran", summary: await executeScheduledJobs(config.jobs, `managed_${kind}`, tx) };
  });
}
