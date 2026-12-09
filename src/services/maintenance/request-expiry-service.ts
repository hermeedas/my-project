import { and, asc, eq, inArray, isNull, lt, ne, notExists } from "drizzle-orm";
import { db } from "@/db";
import type { MaintenanceConnection } from "@/db/maintenance-connection";
import { requests, offers, payments, disputes } from "@/db/schema";

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 100;
const rules = [
  { status: "created", days: 7, reason: "درخواست پس از ۷ روز بدون انتشار منقضی شد" },
  { status: "waiting_for_offers", days: 30, reason: "درخواست پس از ۳۰ روز بدون دریافت پیشنهاد فعال منقضی شد" },
  { status: "offers_received", days: 30, reason: "درخواست پس از ۳۰ روز بدون انتخاب متخصص یا پیشنهاد فعال منقضی شد" },
] as const;

export interface ExpiryResult {
  expiredCount: number;
  details: Array<{ requestId: string; previousStatus: string; reason: string }>;
}

/** Cancels stale requests, never deleting them or touching financial history. */
export async function expireStaleRequests(conn: MaintenanceConnection = db, callerOwnsTransaction = false): Promise<ExpiryResult> {
  const now = new Date();
  const details: ExpiryResult["details"] = [];

  for (const { status, days, reason } of rules) {
    const cutoff = new Date(now.getTime() - days * DAY_MS);
    const apply = async (tx: MaintenanceConnection) => {
      const eligible = and(
        eq(requests.status, status),
        lt(requests.createdAt, cutoff),
        isNull(requests.selectedOfferId),
        isNull(requests.selectedSpecialistId),
        notExists(tx.select({ id: offers.id }).from(offers).where(and(
          eq(offers.requestId, requests.id), inArray(offers.status, ["pending", "accepted"]),
        ))),
        // Block expiry on any payment, even when legacy statuses disagree.
        notExists(tx.select({ id: payments.id }).from(payments).where(eq(payments.requestId, requests.id))),
        notExists(tx.select({ id: disputes.id }).from(disputes).where(and(
          eq(disputes.requestId, requests.id), ne(disputes.status, "closed"),
        ))),
      );
      const batch = await tx.select({ id: requests.id }).from(requests).where(eligible)
        .orderBy(asc(requests.createdAt), asc(requests.id)).limit(BATCH_SIZE)
        .for("update", { skipLocked: true });
      if (batch.length === 0) return [];

      // Recheck every predicate in a fresh statement after acquiring the locks.
      // Count only rows we actually transitioned, not rows initially selected.
      return tx.update(requests).set({ status: "cancelled", updatedAt: now })
        .where(and(inArray(requests.id, batch.map(({ id }) => id)), eligible))
        .returning({ id: requests.id });
    };
    const expired = callerOwnsTransaction ? await apply(conn) : await conn.transaction(apply);
    details.push(...expired.map(({ id }) => ({ requestId: id, previousStatus: status, reason })));
  }

  return { expiredCount: details.length, details };
}
