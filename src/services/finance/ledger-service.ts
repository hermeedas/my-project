// ─── KARIXO LEDGER SERVICE ─────────────────────────────────────────────────
// Append-only financial events. Callers never UPDATE or DELETE a posted row.
// Wallet cache rows are refreshed from SUM(ledger), never via balance +=.

import { createHmac, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ledgerEntries } from "@/db/schema";
import {
  PLATFORM_CURRENCY,
  toMinorAllowZero,
  type CurrencyCode,
} from "@/core/finance/money";

type Conn = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface PayableSnapshot {
  userId: string;
  availableMinor: bigint;
  pendingMinor: bigint;
  currency: CurrencyCode;
}

export class PayableLedgerIntegrityError extends Error {
  constructor(readonly code: "PAYABLE_LEDGER_INVALID" | "PAYABLE_LEDGER_NEGATIVE") {
    super(code);
    this.name = "PayableLedgerIntegrityError";
  }
}

export async function computePayables(conn: Conn, userId: string): Promise<PayableSnapshot> {
  // One statement snapshot for both accounts. Mixed currency, legacy invalid
  // amounts, and negative balances are review cases, not spendable balances.
  const { rows: [row] } = await conn.execute(sql`
    SELECT coalesce(sum(n) FILTER (WHERE account = 'specialist_payable_settled'), 0)::text AS available,
           coalesce(sum(n) FILTER (WHERE account = 'specialist_payable_pending'), 0)::text AS pending,
           coalesce(bool_or(currency <> 'TOMAN' OR amount_minor <= 0 OR amount <> amount_minor), false) AS invalid
    FROM (
      SELECT account, CASE WHEN direction = 'credit' THEN amount_minor::numeric ELSE -amount_minor::numeric END AS n,
             currency, amount, amount_minor
      FROM public.ledger_entries
      WHERE actor_id = ${userId} AND status = 'posted'
        AND account IN ('specialist_payable_settled', 'specialist_payable_pending')
    ) entries
  `);
  if (!row || row.invalid !== false || typeof row.available !== "string" || typeof row.pending !== "string") {
    throw new PayableLedgerIntegrityError("PAYABLE_LEDGER_INVALID");
  }
  const availableMinor = BigInt(row.available);
  const pendingMinor = BigInt(row.pending);
  if (availableMinor < 0n || pendingMinor < 0n) throw new PayableLedgerIntegrityError("PAYABLE_LEDGER_NEGATIVE");
  return { userId, availableMinor, pendingMinor, currency: PLATFORM_CURRENCY };
}

export async function writeFinancialAudit(input: {
  actorId: string;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  amountMinor?: bigint;
  currency?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const keyHex = process.env.DATABASE_RLS_CONTEXT_SECRET;
    if (!keyHex || !/^[a-fA-F0-9]{64}$/.test(keyHex) || !input.actorId) return;
    const amountMinor = input.amountMinor == null ? null : Number(input.amountMinor);
    if (amountMinor !== null && !Number.isSafeInteger(amountMinor)) return;
    const id = randomUUID();
    const nonce = randomUUID();
    const beforeState = input.beforeState == null ? null : JSON.stringify(input.beforeState);
    const afterState = input.afterState == null ? null : JSON.stringify(input.afterState);
    const metadata = JSON.stringify(input.metadata ?? {});
    await db.transaction(async (tx) => {
      const proofResult = await tx.execute(sql`SELECT txid_current()::text AS xid,
        jsonb_build_array('karixo.financial.audit.v1'::text,txid_current()::text,${nonce}::text,${id}::text,
          ${input.actorId}::text,${input.actorRole ?? null}::text,${input.action}::text,${input.entityType}::text,
          ${input.entityId ?? null}::text,${beforeState}::jsonb,${afterState}::jsonb,${amountMinor}::integer,
          ${input.currency ?? PLATFORM_CURRENCY}::text,${input.reason ?? null}::text,${metadata}::jsonb)::text AS payload`);
      const proof = proofResult.rows[0] as { xid?: string; payload?: string } | undefined;
      if (!proof?.xid || !proof.payload) throw new Error("financial_audit_proof_unavailable");
      const signature = createHmac("sha256", Buffer.from(keyHex, "hex")).update(proof.payload, "utf8").digest("hex");
      await tx.execute(sql`SELECT public.karixo_rls_append_financial_audit(
        ${id}::uuid,${input.actorId}::text,${input.actorRole ?? null}::text,${input.action}::text,
        ${input.entityType}::text,${input.entityId ?? null}::text,${beforeState}::jsonb,${afterState}::jsonb,
        ${amountMinor}::integer,${input.currency ?? PLATFORM_CURRENCY}::text,${input.reason ?? null}::text,
        ${metadata}::jsonb,${nonce}::uuid,${proof.xid}::bigint,${signature}::text)`);
    });
  } catch {
    // Audit failure remains non-fatal for the originating operation, but no
    // unsigned/direct table write is attempted as a fallback.
  }
}

export { toMinorAllowZero };
