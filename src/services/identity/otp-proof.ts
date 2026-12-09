import { createHash, createHmac, randomUUID } from "node:crypto";
import { signRlsDatabaseAction } from "@/db/rls-identity";
import type { IdentitySubject } from "@/core/identity/domain";
import { pilotFingerprintKey, pilotUser } from "./pilot-config";

export function identityFingerprint(key: Buffer, purpose: "claim" | "national" | "phone" | "scope" | "phrase" | "clip" | "iban" | "change", value: string): string {
  return createHmac("sha256", key).update(`karixo.identity.v1:${purpose}\0`).update(value).digest("hex");
}

export function identityClaimFingerprint(key: Buffer, subject: IdentitySubject): string {
  return identityFingerprint(key, "claim", JSON.stringify([subject.mobile, subject.nationalCode, subject.birthDate, subject.firstName, subject.lastName, subject.fatherName]));
}

async function signedClientCall<T>(pool: Pick<import("pg").Pool,"connect">, payloadFor: (xid:string,nonce:string)=>string,
  queryFor: (client: import("pg").PoolClient,xid:string,nonce:string,signature:string)=>Promise<T>): Promise<T> {
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const xid=(await client.query<{xid:string}>("SELECT txid_current()::text AS xid")).rows[0]?.xid;
    if(!xid) throw new Error("identity transaction unavailable");
    const nonce=randomUUID();
    const signature=signRlsDatabaseAction(payloadFor(xid,nonce));
    const result=await queryFor(client,xid,nonce,signature);
    await client.query("COMMIT");
    return result;
  } catch(error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { client.release(); }
}

/** Called only after the OTP challenge was consumed and a real session minted. */
export async function recordPilotOtpProof(input: { userId: string; role: string; phone: string; token: string; challengeId?: string }) {
  const key = pilotFingerprintKey(process.env);
  if (!key || !pilotUser(process.env, input.userId, input.role)) return;
  const fixture = process.env.NODE_ENV === "test" && !input.challengeId;
  if (!input.challengeId && !fixture) return;
  try {
    const { pool } = await import("@/db");
    const tokenHash = createHash("sha256").update(input.token).digest("hex");
    const phoneFingerprint=identityFingerprint(key,"phone",input.phone);
    const challengeId=input.challengeId??null;
    await signedClientCall(pool,
      (xid,nonce)=>`karixo.auth.identity.otp.proof.v1|${xid}|${nonce}|${input.userId}|${input.phone}|${tokenHash}|${phoneFingerprint}|${challengeId??""}|${fixture}`,
      (client,xid,nonce,signature)=>client.query(`SELECT public.karixo_auth_record_identity_otp_proof(
        $1,$2,$3,$4,$5::uuid,$6,$7::bigint,$8::uuid,$9)`,
        [input.userId,input.phone,tokenHash,phoneFingerprint,challengeId,fixture,xid,nonce,signature]),
    );
  } catch {
    // An unavailable pilot must not break the existing login flow or log SQL/PII.
  }
}

/** Only call after the strict gateway acknowledges a successful SMS request. */
export async function recordAcceptedIdentitySms(pool: Pick<import("pg").Pool,"connect">, challengeId: string) {
  return signedClientCall(pool,
    (xid,nonce)=>`karixo.auth.otp.delivery.record.v1|${xid}|${nonce}|${challengeId}`,
    async(client,xid,nonce,signature)=>{
      const result=await client.query<{accepted:boolean}>("SELECT public.karixo_auth_otp_record_identity_delivery($1::uuid,$2::bigint,$3::uuid,$4) AS accepted",[challengeId,xid,nonce,signature]);
      return result.rows[0]?.accepted===true;
    },
  );
}

export async function consumeAcceptedChangeSms(pool: Pick<import("pg").Pool,"connect">, challengeId: string, phone:string, purpose:string) {
  return signedClientCall(pool,
    (xid,nonce)=>`karixo.auth.otp.delivery.consume.v1|${xid}|${nonce}|${challengeId}|${phone}|${purpose}`,
    async(client,xid,nonce,signature)=>{
      const result=await client.query<{consumed:boolean}>("SELECT public.karixo_auth_otp_consume_identity_delivery($1::uuid,$2,$3,$4::bigint,$5::uuid,$6) AS consumed",[challengeId,phone,purpose,xid,nonce,signature]);
      return result.rows[0]?.consumed===true;
    },
  );
}
