import { sql } from "drizzle-orm";
import { db } from "@/db";

const MAX_SUBJECTS = 250;

const findingOrder = [
  "not_specialist", "ledger_missing", "cache_missing", "ledger_currency", "cache_currency",
  "ledger_amount_invalid", "cache_amount_invalid", "raw_negative", "settled_mismatch", "pending_mismatch",
] as const;

/** Internal, read-only current snapshot; no route, CLI, opening entries, or
 * attestation. Caller supplies a bounded, independently selected cohort.
 * Output slots are indexes into the input, never identifiers or amounts. */
export async function reviewPayableBaseline(specialistUserIds: readonly string[]) {
  if (!Array.isArray(specialistUserIds) || specialistUserIds.length === 0 || specialistUserIds.length > MAX_SUBJECTS ||
      new Set(specialistUserIds).size !== specialistUserIds.length || [...specialistUserIds].some((id) =>
        typeof id !== "string" || !id || id.length > 200 || id.trim() !== id || /[\u0000-\u001f\u007f]/.test(id))) {
    throw new Error("PAYABLE_BASELINE_SCOPE_INVALID");
  }

  const orderedScope = sql.join(specialistUserIds.map((id, i) => sql`(${id}::text, ${i}::int)`), sql`, `);
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
    const result = await tx.execute(sql`
      WITH cohort(user_id, slot) AS (VALUES ${orderedScope}), sums AS (
        SELECT l.actor_id,
               count(*) AS n,
               bool_or(l.currency IS DISTINCT FROM 'TOMAN') AS wrong_currency,
               bool_or(l.amount_minor <= 0 OR l.amount <> l.amount_minor) AS invalid_amount,
               COALESCE(sum(CASE WHEN l.direction = 'credit' THEN l.amount_minor::numeric ELSE -l.amount_minor::numeric END)
                 FILTER (WHERE l.account = 'specialist_payable_settled'), 0) AS settled,
               COALESCE(sum(CASE WHEN l.direction = 'credit' THEN l.amount_minor::numeric ELSE -l.amount_minor::numeric END)
                 FILTER (WHERE l.account = 'specialist_payable_pending'), 0) AS pending
          FROM public.ledger_entries l JOIN cohort c ON c.user_id = l.actor_id
         WHERE l.status = 'posted' AND l.account IN ('specialist_payable_settled', 'specialist_payable_pending')
         GROUP BY l.actor_id
      ), observed AS (
        SELECT c.slot, p.id IS NOT NULL AS has_profile, w.id IS NOT NULL AS has_cache,
               w.currency, w.available_balance, w.locked_balance, s.n,
               coalesce(s.wrong_currency, false) AS ledger_currency,
               coalesce(s.invalid_amount, false) AS ledger_amount_invalid,
               coalesce(s.settled, 0) AS settled, coalesce(s.pending, 0) AS pending
          FROM cohort c LEFT JOIN public.specialist_profiles p ON p.user_id = c.user_id
          LEFT JOIN public.wallets w ON w.user_id = c.user_id LEFT JOIN sums s ON s.actor_id = c.user_id
      )
      SELECT slot, NOT has_profile AS not_specialist, n IS NULL AS ledger_missing, NOT has_cache AS cache_missing,
             ledger_currency, has_cache AND currency IS DISTINCT FROM 'TOMAN' AS cache_currency, ledger_amount_invalid,
             coalesce(available_balance < 0 OR locked_balance < 0 OR trunc(available_balance) <> available_balance OR
               trunc(locked_balance) <> locked_balance OR available_balance = 'NaN'::numeric OR locked_balance = 'NaN'::numeric, false) AS cache_amount_invalid,
             settled < 0 OR pending < 0 AS raw_negative,
             -- Never compare a sum of different units or suspect ledger rows with a wallet.
             has_cache AND currency = 'TOMAN' AND NOT ledger_currency AND NOT ledger_amount_invalid AND available_balance <> settled AS settled_mismatch,
             has_cache AND currency = 'TOMAN' AND NOT ledger_currency AND NOT ledger_amount_invalid AND locked_balance <> pending AS pending_mismatch
        FROM observed ORDER BY slot
    `);
    return result.rows;
  }, { accessMode: "read only", isolationLevel: "repeatable read" });

  if (rows.length !== specialistUserIds.length || rows.some((row, i) => row.slot !== i ||
      findingOrder.some((key) => typeof row[key] !== "boolean"))) throw new Error("PAYABLE_BASELINE_SNAPSHOT_INVALID");

  return {
    kind: "payable_baseline_review" as const,
    version: 1 as const,
    openingBalanceAuthorized: false as const,
    rows: rows.map((row, slot) => ({ slot, findings: findingOrder.filter((key) => row[key] === true) })),
  };
}
