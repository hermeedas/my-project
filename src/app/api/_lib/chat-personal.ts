import { sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messages } from "@/db/schema";

export const chatParticipantStateEnabled = () => process.env.CHAT_PARTICIPANT_STATE === "true";

// Rollout flags control writes, not the lifetime of stored privacy choices.
// Cache presence only: a running replica must see a later schema installation.
// Once observed, a missing relation or probe failure fails closed.
let installed = false;
export async function chatPrivacyFiltersEnabled(connection: Pick<typeof db, "execute"> = db): Promise<boolean> {
  if (installed || chatParticipantStateEnabled() || process.env.CHAT_PRIVACY_FILTERS === "true") return true;
  const [row] = (await connection.execute<{ installed: boolean }>(sql`
    select to_regclass('public.chat_participant_state') is not null
        OR to_regclass('public.chat_hidden_messages') is not null as installed
  `)).rows;
  if (!row) throw new Error("Chat privacy state unavailable");
  installed ||= row.installed;
  return installed;
}

export function personalArchiveStatus(userId: string, enabled: boolean) {
  return enabled ? sql<boolean>`coalesce((select s.archived from public.chat_participant_state s
    where s.conversation_id = ${conversations.id} and s.user_id = ${userId}), false)` : sql<boolean>`false`;
}

export function visibleChatMessage(userId: string, enabled: boolean) {
  if (!enabled) return undefined;
  return sql`not exists (select 1 from public.chat_participant_state s where s.user_id = ${userId}
      and s.conversation_id = ${messages.conversationId} and ${messages.createdAt} <= s.hidden_through)
    and not exists (select 1 from public.chat_hidden_messages h where h.user_id = ${userId} and h.message_id = ${messages.id})`;
}

export function personalLatestMessage(userId: string, enabled: boolean) {
  if (!enabled) return sql<null>`null`;
  // Resolve the preview and its timestamp from the same visible row. Stored
  // shared previews may not match any current message on imported threads.
  return sql<{ preview: string; at: string } | null>`(
    select jsonb_build_object('preview', case
      when ${messages.attachmentUrl} is not null then
        case when ${messages.attachmentType} like 'image/%' then '[تصویر]' else '[فایل]' end
      else left(coalesce(${messages.content}, ''), 120) end,
      'at', to_char(${messages.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    from public.messages where ${messages.conversationId} = ${conversations.id} and ${visibleChatMessage(userId, enabled)}
    order by ${messages.createdAt} desc, ${messages.id} desc limit 1
  )`;
}
