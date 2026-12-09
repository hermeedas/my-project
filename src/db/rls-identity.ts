import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient } from "pg";
import { sql } from "drizzle-orm";
import type { db } from "@/db";

type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Database = typeof db;
type IdentityQueryArgs = [query: string | { text: string; [key: string]: unknown }, values?: unknown[]];

const SUBJECT_PATTERN = /^[^|\u0000-\u001f]{1,255}$/;
const MAX_CLOCK_SKEW_SECONDS = 30;
const identityStorage = new AsyncLocalStorage<RlsUserIdentity | undefined>();
const clientTransactions = new WeakMap<PoolClient, { active: boolean; subject?: string }>();
const CLIENT_HOOKED = Symbol.for("karixo.rls.pool-client-hooked");

export interface RlsUserIdentity {
  readonly kind: "user";
  /** Must come from a verified server-side session, never request JSON/headers. */
  readonly subject: string;
}

function validateIdentity(identity: RlsUserIdentity): void {
  if (identity.kind !== "user" || !SUBJECT_PATTERN.test(identity.subject)) throw new Error("Invalid RLS identity");
}

/** Enter a server-verified user scope for the remainder of this request's async chain. */
export function enterRlsUserIdentity(identity: RlsUserIdentity): void {
  validateIdentity(identity);
  identityStorage.enterWith(Object.freeze({ kind: "user", subject: identity.subject }));
}

/** Prefer this structured scope in workers and non-HTTP service entry points. */
export function runWithRlsUserIdentity<T>(identity: RlsUserIdentity, work: () => Promise<T>): Promise<T> {
  validateIdentity(identity);
  return identityStorage.run(Object.freeze({ kind: "user", subject: identity.subject }), () => Promise.resolve().then(work));
}

export function currentRlsUserIdentity(): RlsUserIdentity | undefined {
  return identityStorage.getStore();
}

function signingKey(): Buffer {
  const value = process.env.DATABASE_RLS_CONTEXT_SECRET;
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error("DATABASE_RLS_CONTEXT_SECRET must be a dedicated 256-bit hex secret");
  }
  return Buffer.from(value, "hex");
}

function payload(subject: string, issuedAt: number, nonce: string, transactionId: string): string {
  return `${subject}|${issuedAt}|${nonce}|${transactionId}`;
}

/** Sign a purpose-bound SQL operation for one open transaction. Callers must
 * construct a fixed operation prefix and validate/encode every argument. */
export function signRlsDatabaseAction(actionPayload: string): string {
  if (typeof actionPayload !== "string" || actionPayload.length < 1 || actionPayload.length > 8192 || /[\u0000-\u001f]/.test(actionPayload)) {
    throw new Error("Invalid RLS database action payload");
  }
  return createHmac("sha256", signingKey()).update(actionPayload, "utf8").digest("hex");
}

/** Produces the proof consumed by the database SECURITY DEFINER setter. */
export function signRlsUserIdentity(
  identity: RlsUserIdentity,
  transactionId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  nonce: string = randomUUID(),
): { subject: string; issuedAt: number; nonce: string; transactionId: string; signature: string } {
  validateIdentity(identity);
  if (!Number.isSafeInteger(nowSeconds) || !/^[0-9a-f-]{36}$/i.test(nonce) || !/^\d{1,20}$/.test(transactionId)) {
    throw new Error("Invalid RLS identity proof parameters");
  }
  const message = payload(identity.subject, nowSeconds, nonce, transactionId);
  return {
    subject: identity.subject,
    issuedAt: nowSeconds,
    nonce,
    transactionId,
    signature: createHmac("sha256", signingKey()).update(message, "utf8").digest("hex"),
  };
}

/** Constant-time local proof comparison, useful for boundary tests only. */
export function verifyRlsUserIdentityProof(
  identity: RlsUserIdentity,
  proof: ReturnType<typeof signRlsUserIdentity>,
  currentTransactionId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (proof.subject !== identity.subject || proof.transactionId !== currentTransactionId || Math.abs(nowSeconds - proof.issuedAt) > MAX_CLOCK_SKEW_SECONDS) return false;
  try {
    const expected = Buffer.from(signRlsUserIdentity(identity, proof.transactionId, proof.issuedAt, proof.nonce).signature, "hex");
    const actual = Buffer.from(proof.signature, "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Install a verified identity in the open PostgreSQL transaction. */
export async function setRlsUserIdentity(tx: DatabaseTransaction, identity: RlsUserIdentity): Promise<void> {
  validateIdentity(identity);
  const result = await tx.execute(sql`SELECT txid_current()::text AS xid`);
  const xid = (result as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
  if (!xid) throw new Error("Unable to bind RLS identity to the active PostgreSQL transaction");
  const proof = signRlsUserIdentity(identity, xid);
  await tx.execute(sql`
    SELECT public.karixo_rls_set_user_identity(
      ${proof.subject}, ${proof.issuedAt}, ${proof.nonce}::uuid,
      ${proof.transactionId}::bigint, ${proof.signature}
    )
  `);
}

/**
 * Explicit transaction boundary for services/workers. Use the provided handle
 * for atomic work. With the opt-in pool adapter enabled, ambient global-pool
 * calls receive the same identity in a separate transaction—not the atomic tx.
 */
export async function withRlsUserTransaction<T>(
  database: Database,
  identity: RlsUserIdentity,
  work: (tx: DatabaseTransaction) => Promise<T>,
): Promise<T> {
  validateIdentity(identity);
  return runWithRlsUserIdentity(identity, () => database.transaction(async (tx) => {
    await setRlsUserIdentity(tx, identity);
    return work(tx);
  }));
}

/** Jobs acting for one user must use the immutable owner from their enqueue record. */
export async function withRlsJobUser<T>(
  database: Database,
  ownerUserId: string,
  work: (tx: DatabaseTransaction) => Promise<T>,
): Promise<T> {
  return withRlsUserTransaction(database, { kind: "user", subject: ownerUserId }, work);
}

function queryText(args: IdentityQueryArgs): string {
  return typeof args[0] === "string" ? args[0] : args[0].text;
}

function isBegin(text: string): boolean {
  return /^\s*(BEGIN|START\s+TRANSACTION)\b/i.test(text);
}
function isEnd(text: string): boolean {
  return /^\s*(COMMIT|END|ROLLBACK)\b/i.test(text) && !/^\s*ROLLBACK\s+TO\b/i.test(text);
}

/**
 * Opt-in pg Pool instrumentation. It binds each standalone query in its own
 * BEGIN/COMMIT and binds explicit pool transactions immediately after BEGIN.
 * Must be installed before the first Pool connection is created. It is inert
 * unless DATABASE_RLS_CONTEXT_ENABLED=true.
 */
export function installRlsPoolHooks(pool: Pool): void {
  pool.on("connect", (client) => {
    if ((client as PoolClient & { [CLIENT_HOOKED]?: boolean })[CLIENT_HOOKED]) return;
    (client as PoolClient & { [CLIENT_HOOKED]?: boolean })[CLIENT_HOOKED] = true;
    const original = client.query.bind(client) as (...args: unknown[]) => unknown;
    clientTransactions.set(client, { active: false });

    const callOriginal = (args: unknown[]): Promise<unknown> => new Promise((resolve, reject) => {
      let actual = [...args];
      if (typeof actual[actual.length - 1] === "function") actual.pop();
      try {
        original(...actual, (error: unknown, result: unknown) => error ? reject(error) : resolve(result));
      } catch (error) {
        reject(error);
      }
    });

    const bind = async (identity: RlsUserIdentity): Promise<void> => {
      const xidResult = await callOriginal(["SELECT txid_current()::text AS xid"]);
      const xid = (xidResult as { rows?: Array<{ xid?: string }> }).rows?.[0]?.xid;
      if (!xid) throw new Error("RLS transaction ID unavailable");
      const proof = signRlsUserIdentity(identity, xid);
      await callOriginal(["SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)",
        [proof.subject, proof.issuedAt, proof.nonce, proof.transactionId, proof.signature]]);
    };

    const wrapped = (...rawArgs: unknown[]): unknown => {
      const callback = typeof rawArgs[rawArgs.length - 1] === "function" ? rawArgs[rawArgs.length - 1] as (error: Error | null, result?: unknown) => void : undefined;
      const args = callback ? rawArgs.slice(0, -1) : rawArgs;
      const text = typeof args[0] === "string" ? args[0] : (args[0] && typeof args[0] === "object" && "text" in args[0] ? String((args[0] as {text: unknown}).text) : "");
      const enabled = process.env.DATABASE_RLS_CONTEXT_ENABLED === "true";
      const scopedIdentity = currentRlsUserIdentity();
      const identity = enabled ? scopedIdentity : undefined;
      const state = clientTransactions.get(client)!;

      let operation: Promise<unknown>;
      if (!text) {
        operation = callOriginal(args);
      } else if (state.active && state.subject && (!scopedIdentity || state.subject !== scopedIdentity.subject)) {
        operation = Promise.reject(new Error("RLS_TRANSACTION_IDENTITY_MISMATCH"));
      } else if (!identity) {
        if (isBegin(text)) {
          operation = callOriginal(args).then((result) => {
            clientTransactions.set(client, { active: true });
            return result;
          });
        } else if (state.active && isEnd(text)) {
          operation = callOriginal(args).finally(() => clientTransactions.set(client, { active: false }));
        } else {
          operation = callOriginal(args);
        }
      } else if (state.active) {
        if (!state.subject) {
          operation = Promise.reject(new Error("RLS_TRANSACTION_STARTED_WITHOUT_IDENTITY"));
        } else if (isEnd(text)) {
          operation = callOriginal(args).finally(() => clientTransactions.set(client, { active: false }));
        } else {
          operation = callOriginal(args);
        }
      } else if (isBegin(text)) {
        operation = callOriginal(args).then(async (result) => {
          clientTransactions.set(client, { active: true, subject: identity.subject });
          try {
            await bind(identity);
            return result;
          } catch (error) {
            await callOriginal(["ROLLBACK"]).catch(() => {});
            clientTransactions.set(client, { active: false });
            throw error;
          }
        });
      } else if (isEnd(text)) {
        operation = callOriginal(args);
      } else {
        operation = (async () => {
          await callOriginal(["BEGIN"]);
          clientTransactions.set(client, { active: true, subject: identity.subject });
          try {
            await bind(identity);
            const result = await callOriginal(args);
            await callOriginal(["COMMIT"]);
            return result;
          } catch (error) {
            await callOriginal(["ROLLBACK"]).catch(() => {});
            throw error;
          } finally {
            clientTransactions.set(client, { active: false });
          }
        })();
      }

      if (callback) {
        operation.then((result) => callback(null, result), (error: Error) => callback(error));
        return undefined;
      }
      return operation;
    };
    client.query = wrapped as PoolClient["query"];
  });
}
