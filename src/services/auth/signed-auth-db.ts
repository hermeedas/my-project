import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { signRlsDatabaseAction } from "@/db/rls-identity";

/** Execute one fixed-purpose auth function with a signature bound to this xid.
 * The caller supplies only a closed SQL template and its canonical payload. */
type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function signedAuthTxCall<T>(
  tx: DatabaseTransaction,
  payloadFor: (xid: string, nonce: string) => string,
  statementFor: (xid: string, nonce: string, signature: string) => SQL,
): Promise<T> {
  const identityResult = await tx.execute(sql`SELECT txid_current()::text AS xid`);
  const xid = (identityResult as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
  if (!xid) throw new Error("Authentication transaction ID unavailable");
  const nonce = randomUUID();
  const signature = signRlsDatabaseAction(payloadFor(xid, nonce));
  return await tx.execute(statementFor(xid, nonce, signature)) as unknown as T;
}

export async function signedAuthCall<T>(
  payloadFor: (xid: string, nonce: string) => string,
  statementFor: (xid: string, nonce: string, signature: string) => SQL,
): Promise<T> {
  return db.transaction((tx) => signedAuthTxCall<T>(tx, payloadFor, statementFor));
}
