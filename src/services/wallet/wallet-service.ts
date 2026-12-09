// Specialist payable accounting, backed only by evidence-bound PostgreSQL operations.
// The Runtime role cannot insert ledger rows or update wallet caches directly.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PLATFORM_CURRENCY, minorToNumber, toMinor } from "@/core/finance/money";
import { computePayables } from "@/services/finance/ledger-service";

export type PayableTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface WalletSnapshot {
  userId: string;
  availableBalance: number;
  lockedBalance: number;
}

function toSnapshot(snap: Awaited<ReturnType<typeof computePayables>>): WalletSnapshot {
  return { userId: snap.userId, availableBalance: minorToNumber(snap.availableMinor), lockedBalance: minorToNumber(snap.pendingMinor) };
}

export type CapturedPayable = Readonly<{
  userId: string;
  paymentId: string;
  requestId: string;
  captureTransactionId: string;
  amountMinor: bigint;
}>;

/** Read-only integrity classification for legacy reconciliation tooling. */
export async function inspectCaptureLedger(tx: PayableTransaction, capture: CapturedPayable) {
  const amount = validatedCapture(capture);
  const { rows } = await tx.execute(sql`
    SELECT transaction_id AS "transactionId",request_id AS "requestId",payment_id AS "paymentId",
      refund_id AS "refundId",settlement_id AS "settlementId",actor_id AS "actorId",entry_type AS "entryType",
      amount_minor AS "amountMinor",amount,currency,direction,account,status
    FROM public.ledger_entries
    WHERE account IN ('specialist_payable_pending','specialist_payable_settled')
      AND (payment_id=${capture.paymentId} OR transaction_id=${capture.captureTransactionId}::uuid)
    ORDER BY id LIMIT 2`);
  if (rows.length === 0) return "capture_line_missing" as const;
  if (rows.length !== 1) return "capture_lines_conflict" as const;
  const [line] = rows as Array<Record<string, unknown>>;
  if (line.account !== "specialist_payable_pending" || line.direction !== "credit" ||
      line.entryType !== "specialist_payable" || line.status !== "posted" || line.currency !== PLATFORM_CURRENCY ||
      line.actorId !== capture.userId || line.paymentId !== capture.paymentId || line.requestId !== capture.requestId ||
      line.transactionId !== capture.captureTransactionId || line.refundId !== null || line.settlementId !== null ||
      BigInt(String(line.amountMinor)) !== amount || Number(line.amount) !== Number(amount)) return "capture_line_mismatch" as const;
  return "capture_line_verified" as const;
}

function validatedCapture(capture: CapturedPayable): bigint {
  if (!capture.paymentId || !capture.requestId || !capture.userId || !capture.captureTransactionId) {
    throw new Error("PAYABLE_CAPTURE_BINDING_INVALID");
  }
  return toMinor(capture.amountMinor.toString());
}

async function callBoolean(tx: PayableTransaction, query: ReturnType<typeof sql>) {
  const { rows: [row] } = await tx.execute(query);
  return row?.ok === true;
}

// Acquire this before any balance decision and keep it until the surrounding
// financial transaction commits. SQL inserts/locks the cache row under a
// tightly scoped SECURITY DEFINER function; callers cannot edit its balances.
export async function lockPayableAccount(tx: PayableTransaction, userId: string): Promise<void> {
  const locked = await callBoolean(tx, sql`SELECT public.karixo_lock_payable_account(${userId},true) AS ok`);
  if (!locked) throw new Error("PAYABLE_LOCK_UNAVAILABLE");
}

async function lockExistingPayableAccount(tx: PayableTransaction, userId: string): Promise<boolean> {
  return callBoolean(tx, sql`SELECT public.karixo_lock_payable_account(${userId},false) AS ok`);
}

export class WalletService {
  /** Capture entries and the initial pending payable are posted atomically. */
  async recordCapture(capture: CapturedPayable, tx: PayableTransaction): Promise<WalletSnapshot> {
    validatedCapture(capture);
    await tx.execute(sql`SELECT public.karixo_ledger_capture_payment(${capture.paymentId}::text,
      ${capture.captureTransactionId}::uuid)`);
    return toSnapshot(await computePayables(tx, capture.userId));
  }

  /** Claim-time check; callers must also hold the account lock before state mutation. */
  async hasCapturedPayable(capture: CapturedPayable, tx: PayableTransaction): Promise<boolean> {
    const amount = validatedCapture(capture);
    return await lockExistingPayableAccount(tx, capture.userId) &&
      await this.inspectCaptureLedger(tx, capture) &&
      (await computePayables(tx, capture.userId)).pendingMinor >= amount;
  }

  async inspectCaptureLedger(tx: PayableTransaction, capture: CapturedPayable): Promise<boolean> {
    const amount = validatedCapture(capture);
    const { rows: [row] } = await tx.execute(sql`
      SELECT count(*)::int AS n FROM public.ledger_entries
      WHERE account='specialist_payable_pending' AND entry_type='specialist_payable' AND direction='credit'
        AND status='posted' AND currency=${PLATFORM_CURRENCY} AND actor_id=${capture.userId}
        AND payment_id=${capture.paymentId} AND request_id=${capture.requestId}
        AND transaction_id=${capture.captureTransactionId}::uuid AND refund_id IS NULL AND settlement_id IS NULL
        AND amount_minor=${Number(amount)} AND amount=${Number(amount)}
    `);
    return row?.n === 1;
  }

  async hasAvailableBalance(userId: string, amount: number, tx: PayableTransaction): Promise<boolean> {
    const amountMinor = toMinor(amount);
    return (await computePayables(tx, userId)).availableMinor >= amountMinor;
  }

  /** Escrow release: a database operation binds both ledger legs to settled escrow evidence. */
  async release(capture: CapturedPayable, escrowId: string, settlementTransactionId: string,
    tx: PayableTransaction): Promise<WalletSnapshot | null> {
    validatedCapture(capture);
    if (!(await this.inspectCaptureLedger(tx, capture))) return null;
    if (!await callBoolean(tx, sql`SELECT public.karixo_ledger_release_escrow(${escrowId}::uuid,
      ${settlementTransactionId}::uuid) AS ok`)) return null;
    return toSnapshot(await computePayables(tx, capture.userId));
  }

  /** Refund consumption and fee reversal are one source-checked database operation. */
  async refund(capture: CapturedPayable, refundId: string, tx: PayableTransaction): Promise<WalletSnapshot | null> {
    const amount = validatedCapture(capture);
    if (!(await this.inspectCaptureLedger(tx, capture))) return null;
    if (!await callBoolean(tx, sql`SELECT public.karixo_ledger_complete_refund(${refundId}::uuid,
      ${capture.userId}::text,${capture.paymentId}::text,${capture.captureTransactionId}::uuid,
      ${Number(amount)}::integer) AS ok`)) return null;
    return toSnapshot(await computePayables(tx, capture.userId));
  }

  /** Reserve a payout only after its pending settlement + transaction exist in this transaction. */
  async reserveWithdrawal(settlementId: string, userId: string, tx: PayableTransaction): Promise<WalletSnapshot | null> {
    if (!await callBoolean(tx, sql`SELECT public.karixo_ledger_reserve_withdrawal(${settlementId}::uuid) AS ok`)) return null;
    return toSnapshot(await computePayables(tx, userId));
  }

  /** Rejected manual payout: append a compensating credit, never edit history. */
  async reverseWithdrawal(settlementId: string, userId: string, tx: PayableTransaction): Promise<WalletSnapshot> {
    await tx.execute(sql`SELECT public.karixo_ledger_reverse_withdrawal(${settlementId}::uuid)`);
    return toSnapshot(await computePayables(tx, userId));
  }

  async getBalance(userId: string): Promise<WalletSnapshot> {
    return toSnapshot(await computePayables(db, userId));
  }

  setBalance(_userId: string, _amount: number): never {
    throw new Error("MANUAL_BALANCE_EDIT_FORBIDDEN");
  }
}

export const walletService = new WalletService();
