import { and, eq, or, sql } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { conversations, specialistProfiles, userBlocks } from "@/db/schema";
import { allowsBrowserMutation } from "./request-origin";
import { requireCallerUser } from "./slice";
import { runWithRlsUserIdentity } from "@/db/rls-identity";

export type ChatTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type ChatCaller = { id: string; role: string };
export const CHAT_PRIVATE = { "Cache-Control": "private, no-store" };
export function chatError(status: number, error: string, message?: string) {
  return NextResponse.json({ error, message }, { status, headers: CHAT_PRIVATE });
}
export function chatNotFound() { return chatError(404, "NOT_FOUND", "گفتگو یافت نشد"); }
export function isChatId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255 && !value.includes("\0");
}

export async function requireChatCaller(req: NextRequest) {
  // Browser cross-origin cookie mutations must not depend on SameSite alone.
  if (!/^(GET|HEAD|OPTIONS)$/i.test(req.method) && !allowsBrowserMutation(req)) {
    return { ok: false as const, res: chatError(403, "ORIGIN_FORBIDDEN") };
  }
  const auth = await requireCallerUser(req);
  if (!auth.ok) auth.res.headers.set("Cache-Control", CHAT_PRIVATE["Cache-Control"]);
  else {
    const expected = req.headers.get("X-Karixo-Expected-User");
    if (expected !== null && expected !== auth.callerUser.user.id) {
      return { ok: false as const, res: chatError(409, "SESSION_CHANGED", "نشست کاربر تغییر کرده است") };
    }
  }
  return auth;
}

/** Wrap route work after verification; ALS.enterWith inside auth cannot affect a caller's pre-existing async context. */
export async function withChatCaller<T>(req: NextRequest, work: (auth: Extract<Awaited<ReturnType<typeof requireChatCaller>>, { ok: true }>) => Promise<T>): Promise<T | NextResponse> {
  const auth = await requireChatCaller(req);
  if (!auth.ok) return auth.res;
  return runWithRlsUserIdentity({ kind: "user", subject: auth.callerUser.user.id }, () => work(auth));
}

/** Authoritative relational membership, not the legacy participantIds JSON. */
export async function chatMembership(id: string, caller: ChatCaller, connection: typeof db | ChatTx = db) {
  const [row] = await connection.select({ conversation: conversations, specialistUserId: specialistProfiles.userId })
    .from(conversations).leftJoin(specialistProfiles, eq(conversations.specialistId, specialistProfiles.id))
    .where(and(eq(conversations.id, id), or(eq(conversations.customerId, caller.id),
      caller.role === "specialist" ? eq(specialistProfiles.userId, caller.id) : undefined))).limit(1);
  if (!row) return null;
  return { ...row, counterpart: row.conversation.customerId === caller.id ? row.specialistUserId : row.conversation.customerId };
}

/** Serialize sends and block changes for the same two users, across threads. */
export async function lockChatPair(tx: ChatTx, a: string, b: string) {
  const pair = JSON.stringify([a, b].sort());
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${pair}, 141307844))`);
}

export async function chatBlockExists(tx: ChatTx, a: string, b: string) {
  const [row] = await tx.select({ id: userBlocks.id }).from(userBlocks).where(or(
    and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)),
    and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a)),
  )).limit(1);
  return Boolean(row);
}

export async function readChatJson(req: NextRequest, maxBytes = 16_384) {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + decoder.decode());
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    void reader.cancel().catch(() => {});
    return null;
  } finally { reader.releaseLock(); }
}
