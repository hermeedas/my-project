import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { signRlsDatabaseAction } from "@/db/rls-identity";

type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function signedProfileTxCall<T>(
  tx: DatabaseTransaction,
  payloadFor: (xid: string, nonce: string) => string,
  statementFor: (xid: string, nonce: string, signature: string) => SQL,
): Promise<T> {
  const result = await tx.execute(sql`SELECT txid_current()::text AS xid`);
  const xid = (result as unknown as { rows: Array<{ xid: string }> }).rows[0]?.xid;
  if (!xid) throw new Error("Profile operation transaction ID unavailable");
  const nonce = randomUUID();
  const signature = signRlsDatabaseAction(payloadFor(xid, nonce));
  return await tx.execute(statementFor(xid, nonce, signature)) as unknown as T;
}

export async function signedProfileCall<T>(
  payloadFor: (xid: string, nonce: string) => string,
  statementFor: (xid: string, nonce: string, signature: string) => SQL,
): Promise<T> {
  return db.transaction((tx) => signedProfileTxCall<T>(tx, payloadFor, statementFor));
}
