// ─── QUALIFICATION DB HELPERS — thin DB glue over the shared engine ─────────
// The decision logic lives in core/trust/qualification.ts (pure, testable);
// this module only maps rows in/out of PostgreSQL. All writes here are
// server-side; client input can never set a qualification status.

import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { specialistServiceQualifications } from "@/db/schema";
import {
  computeInitialQualification,
  getServiceEligibility,
  type QualificationRowLike,
} from "./qualification";
import { type ServiceRiskProfile, type ServiceRiskLevel } from "@/db/service-risk";
import { serviceSlugFromId } from "@/db/service-ids";
import { services } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { resolveRiskProfiles } from "@/db/catalog";

type Db = NodePgDatabase;

/** Resolves a `svc_<slug>` service id (or a raw slug) to its taxonomy slug. */
export function slugFromServiceId(serviceId: string): string {
  return serviceSlugFromId(serviceId) ?? serviceId;
}

/**
 * DB-aware risk resolution for a set of service ids (override → classifier).
 * Never guesses: services with no rule resolve to `profile: null` and callers
 * must fail closed (review_required / denied).
 */
async function resolveProfilesForIds(
  db: Db,
  serviceIds: readonly string[]
): Promise<Map<string, ServiceRiskProfile | null>> {
  const unique = [...new Set(serviceIds)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: services.id, slug: services.slug, name: services.name })
    .from(services)
    .where(inArray(services.id, unique));
  const resolved = await resolveRiskProfiles(db, rows);
  const byId = new Map<string, ServiceRiskProfile | null>();
  for (const id of unique) byId.set(id, resolved.get(id)?.profile ?? null);
  return byId;
}

export interface QualificationRow extends QualificationRowLike {
  id: string;
  specialistId: string;
  serviceId: string;
  evidenceSummary: Record<string, unknown>;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Creates qualification rows for newly claimed services using the engine's
 * deterministic initial qualification. Existing rows are NEVER overwritten
 * (admin reviews and prior decisions are preserved). Identity status comes
 * from the DB profile — never from the caller.
 */
export async function ensureQualificationRows(
  db: Db,
  opts: {
    specialistId: string;
    identityApproved: boolean;
    serviceIds: string[];
  }
): Promise<number> {
  const profiles = await resolveProfilesForIds(db, opts.serviceIds);
  const created: (typeof specialistServiceQualifications.$inferInsert)[] = [];
  for (const serviceId of opts.serviceIds) {
    const risk = profiles.get(serviceId) ?? null;
    if (!risk) {
      // No risk rule for this service anywhere (data drift or an admin row
      // missing its override). Fail CLOSED: visible review_required, never a
      // silent skip and never an invented tier.
      created.push({
        specialistId: opts.specialistId,
        serviceId,
        status: "review_required",
        path: "documented",
        evidenceSummary: {
          reasonFa: "خدمت بدون قاعدهٔ ریسک است — تنظیم سطح ریسک توسط ادمین لازم است",
        },
      });
      continue;
    }
    const initial = computeInitialQualification({
      identityApproved: opts.identityApproved,
      risk,
    });
    created.push({
      specialistId: opts.specialistId,
      serviceId,
      status: initial.status,
      path: initial.path,
      evidenceSummary: { reasonFa: initial.reasonFa },
    });
  }
  if (created.length === 0) return 0;
  const rows = created.map((row) => sql`(
    ${row.specialistId},${row.serviceId},${row.status},${row.path},${JSON.stringify(row.evidenceSummary)}::jsonb
  )`);
  const result = await db.execute(sql`INSERT INTO public.specialist_service_qualifications
    (specialist_id,service_id,status,path,evidence_summary)
    VALUES ${sql.join(rows, sql`, `)}
    ON CONFLICT (specialist_id,service_id) DO NOTHING
    RETURNING id`);
  return (result as unknown as { rows: unknown[] }).rows.length;
}

/**
 * Reconciles engine-managed qualifications after a specialist's identity is
 * approved. A LOW-risk service claimed BEFORE identity approval is created
 * `pending` (path `auto`); once identity is approved it should become
 * `approved` automatically — exactly what `computeInitialQualification`
 * returns for LOW + identity-approved. This closes the gap where such rows
 * stayed `pending` forever because nothing re-ran the engine at approval time.
 *
 * SAFETY: only rows that are still `pending` are ever touched, and only when
 * the engine's fresh decision is `approved` (LOW auto path). Admin decisions
 * (approved/rejected/suspended/review_required) and rows awaiting manual
 * review (MEDIUM/HIGH/CRITICAL, legacy) are NEVER modified — this can only
 * upgrade a pending LOW claim, never downgrade or bypass a real review.
 */
export async function reconcileQualificationsOnIdentityApproval(
  db: Db,
  opts: { specialistId: string; identityApproved: boolean }
): Promise<number> {
  if (!opts.identityApproved) return 0;

  const pending = await db
    .select()
    .from(specialistServiceQualifications)
    .where(
      and(
        eq(specialistServiceQualifications.specialistId, opts.specialistId),
        eq(specialistServiceQualifications.status, "pending")
      )
    );

  const profiles = await resolveProfilesForIds(db, pending.map((r) => r.serviceId));
  const now = new Date();
  let promoted = 0;
  for (const row of pending as QualificationRow[]) {
    const risk = profiles.get(row.serviceId) ?? null;
    if (!risk) continue;
    const initial = computeInitialQualification({ identityApproved: true, risk });
    if (initial.status !== "approved") continue;
    await db
      .update(specialistServiceQualifications)
      .set({
        status: initial.status,
        path: initial.path,
        evidenceSummary: { ...(row.evidenceSummary ?? {}), reasonFa: initial.reasonFa },
        updatedAt: now,
      })
      .where(eq(specialistServiceQualifications.id, row.id));
    promoted += 1;
  }
  return promoted;
}

/** Qualification rows for a specialist, indexed by serviceId. */
export async function getQualificationMap(
  db: Db,
  specialistId: string
): Promise<Map<string, QualificationRow>> {
  const rows = await db
    .select()
    .from(specialistServiceQualifications)
    .where(eq(specialistServiceQualifications.specialistId, specialistId));
  const map = new Map<string, QualificationRow>();
  for (const r of rows) map.set(r.serviceId, r as QualificationRow);
  return map;
}

/** Single qualification row for (specialistId, serviceId). */
export async function getQualification(
  db: Db,
  specialistId: string,
  serviceId: string
): Promise<QualificationRow | null> {
  const [row] = await db
    .select()
    .from(specialistServiceQualifications)
    .where(
      and(
        eq(specialistServiceQualifications.specialistId, specialistId),
        eq(specialistServiceQualifications.serviceId, serviceId)
      )
    )
    .limit(1);
  return (row as QualificationRow | undefined) ?? null;
}

/** All qualification rows for a service (admin / marketplace views). */
export async function getQualificationsForService(
  db: Db,
  serviceId: string
): Promise<QualificationRow[]> {
  const rows = await db
    .select()
    .from(specialistServiceQualifications)
    .where(eq(specialistServiceQualifications.serviceId, serviceId));
  return rows as QualificationRow[];
}

/**
 * SQL fragment: the EXISTS condition that restricts a marketplace / search
 * query to specialists who hold an approved (non-expired) qualification for a
 * given service id or slug. Shared by /api/specialists filters and any other
 * service-scoped consumer, so no query can bypass the qualification gate.
 */
export function approvedQualificationExistsSql(serviceIdExpr: ReturnType<typeof sql>, tablePrefix = "") {
  const col = (name: string) => (tablePrefix ? sql`${sql.raw(tablePrefix)}.${sql.raw(name)}` : sql.raw(name));
  return sql`exists (
    select 1 from ${specialistServiceQualifications}
    where ${specialistServiceQualifications.specialistId} = ${col("id")}
      and ${specialistServiceQualifications.serviceId} = ${serviceIdExpr}
      and ${specialistServiceQualifications.status} = 'approved'
      and (${specialistServiceQualifications.expiresAt} is null or ${specialistServiceQualifications.expiresAt} > now())
  )`;
}

/**
 * Server-side per-service gate used by offers / bookings. Resolves risk +
 * qualification row and returns the shared eligibility decision.
 */
export async function checkServiceEligibility(
  db: Db,
  opts: { specialistId: string; identityApproved: boolean; serviceId: string; now?: Date }
): Promise<ReturnType<typeof getServiceEligibility> & { risk: ServiceRiskProfile | null }> {
  const profiles = await resolveProfilesForIds(db, [opts.serviceId]);
  const risk = profiles.get(opts.serviceId) ?? null;
  if (!risk) {
    return {
      allowed: false,
      code: "QUALIFICATION_REQUIRED",
      messageFa: "خدمت موردنظر در سامانه تعریف نشده است",
      risk: null,
    };
  }
  const qualification = await getQualification(db, opts.specialistId, opts.serviceId);
  const eligibility = getServiceEligibility({
    identityApproved: opts.identityApproved,
    risk,
    qualification,
    now: opts.now,
  });
  return { ...eligibility, risk };
}
