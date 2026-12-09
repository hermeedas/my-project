import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isUuid } from "@/core/validation/identifiers";
import { CHAT_PRIVATE, chatError, chatMembership, chatNotFound, isChatId, lockChatPair, readChatJson, withChatCaller } from "../../../../_lib/chat-access";
import { chatParticipantStateEnabled } from "../../../../_lib/chat-personal";
import { enforceRateLimit } from "../../../../_lib/rate-limit";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withChatCaller(req, async (auth) => {
  const user = auth.callerUser.user;
  const { id } = await context.params;
  const body = await readChatJson(req);
  if (!body || !isChatId(id)) return chatError(400, "VALIDATION_ERROR");
  const action = body.action;
  if (action === "remove-for-all") {
    return await chatMembership(id, user) ? chatError(403, "SHARED_HISTORY_RETAINED", "حذف برای همه طبق سیاست نگهداشت مجاز نیست") : chatNotFound();
  }
  if (!chatParticipantStateEnabled()) return chatError(503, "PERSONAL_STATE_DISABLED");
  if (!(["archive", "restore", "hide-history", "hide-message", "share-presence"] as const).some((allowed) => allowed === action) ||
      (action === "hide-message" && !isUuid(body.messageId)) || (action === "share-presence" && typeof body.enabled !== "boolean")) return chatError(400, "VALIDATION_ERROR");
  const limited = await enforceRateLimit(req, "chat:personal", { max: 40, windowMs: 60_000 }, user.id);
  if (limited) return limited;
  const changed = await db.transaction(async (tx) => {
    const member = await chatMembership(id, user, tx);
    if (!member) return null;
    if (member.counterpart) await lockChatPair(tx, user.id, member.counterpart);
    if ((await chatMembership(id, user, tx))?.counterpart !== member.counterpart) return null;
    let updated;
    if (action === "hide-message") {
      const result = await tx.execute(sql`insert into chat_hidden_messages (message_id, user_id)
        select id, ${user.id} from messages where conversation_id = ${id} and id = ${body.messageId}::uuid on conflict do nothing`);
      updated = result.rowCount;
    } else if (action === "hide-history") {
      const result = await tx.execute(sql`insert into chat_participant_state (conversation_id, user_id, hidden_through)
        select ${id}, ${user.id}, max(created_at) from messages where conversation_id = ${id} having count(*) > 0
        on conflict (conversation_id, user_id) do update set hidden_through = excluded.hidden_through
        where chat_participant_state.hidden_through is null or chat_participant_state.hidden_through < excluded.hidden_through`);
      updated = result.rowCount;
    } else if (action === "share-presence") {
      const result = await tx.execute(sql`insert into chat_participant_state (conversation_id, user_id, share_presence)
        values (${id}, ${user.id}, ${body.enabled}) on conflict (conversation_id, user_id) do update set share_presence = excluded.share_presence
        where chat_participant_state.share_presence is distinct from excluded.share_presence`);
      updated = result.rowCount;
      if (!body.enabled) await tx.execute(sql`delete from chat_presence_leases l using sessions s
        where l.session_id = s.id and s.user_id = ${user.id} and l.conversation_id = ${id}`);
    } else {
      const result = await tx.execute(sql`insert into chat_participant_state (conversation_id, user_id, archived)
        values (${id}, ${user.id}, ${action === "archive"}) on conflict (conversation_id, user_id) do update set archived = excluded.archived
        where chat_participant_state.archived is distinct from excluded.archived`);
      updated = result.rowCount;
    }
    if (updated && (action === "hide-history" || action === "hide-message")) await tx.execute(sql`
      update notifications n set is_read = true, read_at = clock_timestamp()
      where n.user_id = ${user.id} and n.type = 'chat' and not n.is_read
      and exists (select 1 from messages m where m.conversation_id = ${id} and n.metadata->>'messageId' = m.id::text
        and (${action === "hide-history"} or m.id::text = ${typeof body.messageId === "string" ? body.messageId : ""}))`);
    if (updated) await tx.execute(sql`insert into user_activity_logs (user_id, action, entity_type, entity_id)
      values (${user.id}, ${`chat_${action}`}, 'conversation', ${id})`);
    return updated ?? 0;
  });
  return changed === null ? chatNotFound() : NextResponse.json({ success: true, data: { changed: changed > 0 } }, { headers: CHAT_PRIVATE });
  });
}
