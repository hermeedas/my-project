import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { CHAT_PRIVATE, chatBlockExists, chatError, chatMembership, chatNotFound, isChatId, lockChatPair, readChatJson, withChatCaller } from "../../../../_lib/chat-access";
import { chatParticipantStateEnabled } from "../../../../_lib/chat-personal";
import { getSessionToken, hashToken } from "../../../../_lib/session-manager";
import { enforceRateLimit } from "../../../../_lib/rate-limit";

// Presence stays conversation-local, opt-in, and tied to a valid device
// session. PostgreSQL coordinates leases across app replicas; no sticky session.
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withChatCaller(req, async (auth) => {
  if (!chatParticipantStateEnabled()) return chatError(503, "PRESENCE_DISABLED");
  const { id } = await context.params;
  if (!isChatId(id)) return chatNotFound();
  const body = await readChatJson(req);
  if (!body || typeof body.typing !== "boolean" || typeof body.visible !== "boolean") return chatError(400, "VALIDATION_ERROR");
  const token = getSessionToken(req);
  if (!token) return chatError(401, "UNAUTHORIZED");
  const user = auth.callerUser.user;
  const limited = await enforceRateLimit(req, "chat:presence", { max: 45, windowMs: 60_000 }, user.id);
  if (limited) return limited;
  return db.transaction(async (tx) => {
    const member = await chatMembership(id, user, tx);
    if (!member) return chatNotFound();
    const peer = member.counterpart;
    const empty = { sharing: false, online: false, typing: false, lastSeenAt: null };
    const respond = (data: object) => NextResponse.json({ success: true, data }, { headers: CHAT_PRIVATE });
    const [session] = (await tx.execute<{ id: string }>(sql`select public.karixo_rls_session_id_for_token(${hashToken(token)}) AS id`)).rows;
    if (!session) return chatError(401, "UNAUTHORIZED");
    if (!peer || peer === user.id || !member.conversation.isActive || member.conversation.status !== "active") return respond(empty);
    await lockChatPair(tx, user.id, peer);
    if ((await chatMembership(id, user, tx))?.counterpart !== peer || await chatBlockExists(tx, user.id, peer)) return respond(empty);
    const setting = await tx.execute<{ sharing: boolean; peer_sharing: boolean }>(sql`select
      public.karixo_rls_chat_presence_enabled(${id}, ${user.id}) as sharing,
      public.karixo_rls_chat_presence_enabled(${id}, ${peer}) as peer_sharing`);
    const { sharing, peer_sharing: peerSharing } = setting.rows[0] ?? { sharing: false, peer_sharing: false };
    if (body.visible && sharing) {
      // The pair advisory lock above serializes lease writes across app replicas.
      // Avoid INSERT .. ON CONFLICT: PostgreSQL applies the UPDATE RLS check to
      // the proposed row even on a first insert, and that path is rejected.
      const refreshed = await tx.execute(sql`update public.chat_presence_leases
        set seen_at = clock_timestamp(), typing_at = case when ${body.typing} then clock_timestamp() end
        where conversation_id = ${id} and session_id = ${session.id}`);
      if (refreshed.rowCount === 0) {
        await tx.execute(sql`insert into public.chat_presence_leases (conversation_id, session_id, seen_at, typing_at)
          values (${id}, ${session.id}, clock_timestamp(), case when ${body.typing} then clock_timestamp() end)`);
      }
    }
    if (!sharing || !peerSharing) return respond({ ...empty, sharing });
    const state = await tx.execute<{ online: boolean; typing: boolean; last_seen_at: Date | null }>(sql`select
      coalesce(bool_or(l.seen_at > clock_timestamp() - interval '45 seconds'), false) as online,
      coalesce(bool_or(l.typing_at > clock_timestamp() - interval '6 seconds'), false) as typing,
      date_trunc('minute', max(l.seen_at)) as last_seen_at
      from chat_presence_leases l join sessions s on s.id = l.session_id
      where l.conversation_id = ${id} and s.user_id = ${peer} and s.revoked_at is null and s.expires_at > clock_timestamp()
      and l.seen_at > clock_timestamp() - interval '7 days'`);
    const result = state.rows[0];
    return respond({ sharing, online: result.online, typing: result.typing, lastSeenAt: result.last_seen_at });
  });
  });
}
