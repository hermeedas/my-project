// ─── KARIXO DATA RETENTION / CLEANUP SERVICE ──────────────────────────────
// Batch-based, idempotent cleanup for temporary and expired data.
//
// IMPORTANT:
//   - Financial records (payments, transactions, ledger, escrows) are NEVER
//     deleted by this service. Financial history is immutable.
//   - Audit logs related to financial operations are NEVER deleted.
//   - Only non-financial temporary data is cleaned up.
//
// Call each cleanup function independently. All operations are batch-based
// to avoid database pressure. Every function accepts an optional `limit`
// (rows deleted per call): the bounded form is resumable — the same
// `WHERE` predicate selects the next batch on the following tick — which is
// what keeps a single scheduled tick well inside a scheduler budget (P2).

import { lt, and, eq, inArray, sql } from "drizzle-orm";
import { safeServiceErrorCode } from "@/core/observability/error-code";
import { db } from "@/db";
import type { MaintenanceConnection } from "@/db/maintenance-connection";
import {
  adminActivityLogs,
  agentAuditLogs,
} from "@/db/schema";
import { cleanupExpiredOtpChallenges } from "@/services/otp/otp-challenge-service";

// ── Retention Policies ─────────────────────────────────────────────────────

const RETENTION = {
  /** Expired sessions: delete after 7 days past expiry */
  expiredSessions: 7 * 24 * 60 * 60 * 1000,
  /** Read notifications: delete after 90 days */
  readNotifications: 90 * 24 * 60 * 60 * 1000,
  /** User activity logs: delete after 180 days */
  userActivityLogs: 180 * 24 * 60 * 60 * 1000,
  /** Admin activity logs: delete after 365 days (longer for compliance) */
  adminActivityLogs: 365 * 24 * 60 * 60 * 1000,
  /** Agent audit logs: delete after 90 days */
  agentAuditLogs: 90 * 24 * 60 * 60 * 1000,
  /** OTP challenges: delete after 24 hours */
  otpChallenges: 24 * 60 * 60 * 1000,
} as const;

// ── Cleanup Results ────────────────────────────────────────────────────────

export interface CleanupResult {
  table: string;
  deletedCount: number;
  retentionDays: number;
}

function retentionDays(ms: number): number {
  return ms / (24 * 60 * 60 * 1000);
}

// ── Cleanup Functions ──────────────────────────────────────────────────────

/**
 * Removes expired sessions that are past the retention period.
 * Sessions are already expired (expiresAt < now), and we keep them for
 * 7 days for debugging/audit before cleanup.
 */
export async function cleanupExpiredSessions(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  const cutoff = new Date(Date.now() - RETENTION.expiredSessions);
  const boundedLimit = Math.max(1, Math.min(1000, Math.trunc(limit && limit > 0 ? limit : 1000)));
  const result = await conn.execute(sql`SELECT public.karixo_cleanup_expired_sessions(${cutoff.toISOString()}::timestamptz,${boundedLimit}) AS deleted`);
  const rows = (result as unknown as { rows: Array<{ deleted: number }> }).rows;
  return {
    table: "sessions",
    deletedCount: Number(rows[0]?.deleted ?? 0),
    retentionDays: retentionDays(RETENTION.expiredSessions),
  };
}

/**
 * Removes old read notifications.
 * Unread notifications are never deleted — the user should see them.
 */
export async function cleanupOldNotifications(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  // The worker receives only this narrow bounded operation, never SELECT or
  // DELETE on notification rows. The definer function independently fixes the
  // retention predicate and uses SKIP LOCKED for safe concurrent schedulers.
  const batch = Math.max(1, Math.min(10_000, Math.floor(limit ?? 5_000)));
  const result = await conn.execute(sql`SELECT public.karixo_rls_prune_read_notifications(${batch}) AS deleted_count`);
  const deletedCount = Number((result as unknown as { rows?: Array<{ deleted_count: number | string }> })
    .rows?.[0]?.deleted_count ?? 0);
  return {
    table: "notifications",
    deletedCount,
    retentionDays: retentionDays(RETENTION.readNotifications),
  };
}

/**
 * Removes old user activity logs.
 * These are non-financial activity records (login, profile views, etc.).
 * Financial audit logs (financial_audit_logs) are NEVER deleted.
 */
export async function cleanupOldActivityLogs(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  // The runtime/worker roles keep no DELETE on user_activity_logs (0102 RLS
  // boundary): the definer function applies the retention cutoff, uses
  // SKIP LOCKED for concurrent schedulers, and bounds every batch to at most
  // 10 000 rows. The unbounded "delete everything" form no longer exists —
  // a bounded, resumable batch is the only shape the database will accept.
  const cutoff = new Date(Date.now() - RETENTION.userActivityLogs);
  const batch = Math.max(1, Math.min(10_000, Math.trunc(limit && limit > 0 ? limit : 1_000)));
  const result = await conn.execute(sql`SELECT public.karixo_rls_prune_user_activity_logs(${cutoff.toISOString()}::timestamptz,${batch}) AS deleted`);
  const deletedCount = Number((result as unknown as { rows?: Array<{ deleted: number | string }> }).rows?.[0]?.deleted ?? 0);
  return {
    table: "user_activity_logs",
    deletedCount,
    retentionDays: retentionDays(RETENTION.userActivityLogs),
  };
}

/**
 * Removes old admin activity logs.
 * Longer retention (365 days) for compliance purposes.
 */
export async function cleanupOldAdminLogs(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  const cutoff = new Date(Date.now() - RETENTION.adminActivityLogs);
  let deletedCount: number;
  if (limit && limit > 0) {
    const rows = await conn.select({ id: adminActivityLogs.id }).from(adminActivityLogs).where(lt(adminActivityLogs.createdAt, cutoff)).limit(limit);
    if (rows.length === 0) {
      deletedCount = 0;
    } else {
      const result = await conn.delete(adminActivityLogs).where(inArray(adminActivityLogs.id, rows.map((r) => r.id)));
      deletedCount = result.rowCount ?? 0;
    }
  } else {
    const result = await conn.delete(adminActivityLogs).where(lt(adminActivityLogs.createdAt, cutoff));
    deletedCount = result.rowCount ?? 0;
  }
  return {
    table: "admin_activity_logs",
    deletedCount,
    retentionDays: retentionDays(RETENTION.adminActivityLogs),
  };
}

/**
 * Removes old agent audit logs.
 */
export async function cleanupOldAgentLogs(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  const cutoff = new Date(Date.now() - RETENTION.agentAuditLogs);
  let deletedCount: number;
  if (limit && limit > 0) {
    const rows = await conn.select({ id: agentAuditLogs.id }).from(agentAuditLogs).where(lt(agentAuditLogs.createdAt, cutoff)).limit(limit);
    if (rows.length === 0) {
      deletedCount = 0;
    } else {
      const result = await conn.delete(agentAuditLogs).where(inArray(agentAuditLogs.id, rows.map((r) => r.id)));
      deletedCount = result.rowCount ?? 0;
    }
  } else {
    const result = await conn.delete(agentAuditLogs).where(lt(agentAuditLogs.createdAt, cutoff));
    deletedCount = result.rowCount ?? 0;
  }
  return {
    table: "agent_audit_logs",
    deletedCount,
    retentionDays: retentionDays(RETENTION.agentAuditLogs),
  };
}

/**
 * Removes expired OTP challenges.
 */
export async function cleanupOtpChallenges(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult> {
  const count = await cleanupExpiredOtpChallenges(limit, conn);
  return {
    table: "otp_challenges",
    deletedCount: count,
    retentionDays: retentionDays(RETENTION.otpChallenges),
  };
}

/**
 * Runs all cleanup tasks. Returns a summary of what was cleaned.
 * Each task is independent — a failure in one does not block others.
 * `limit` bounds how many rows each task deletes per pass (resumable).
 */
export async function runFullCleanup(limit?: number, conn: MaintenanceConnection = db): Promise<CleanupResult[]> {
  const results: CleanupResult[] = [];

  const tasks = [
    ["sessions", cleanupExpiredSessions],
    ["notifications", cleanupOldNotifications],
    ["user_activity_logs", cleanupOldActivityLogs],
    ["admin_activity_logs", cleanupOldAdminLogs],
    ["agent_audit_logs", cleanupOldAgentLogs],
    ["otp_challenges", cleanupOtpChallenges],
  ] as const;

  for (const [table, task] of tasks) {
    try {
      results.push(await task(limit, conn));
    } catch (err) {
      if (conn !== db) throw err; // managed retention is rolled back as one job
      console.error(`[cleanup] ${table} failed`, { code: safeServiceErrorCode(err) });
      results.push({
        table,
        deletedCount: -1,
        retentionDays: 0,
      });
    }
  }

  return results;
}
