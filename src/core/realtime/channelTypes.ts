// ─── KARIXO REALTIME CHANNEL / EVENT TAXONOMY (P1) ─────────────────────────
// Supabase Realtime delivers Postgres Changes (INSERT/UPDATE/DELETE) per
// table, filtered by the RLS policies of migration 0029. This module maps
// those raw change payloads onto the event types the rest of the app
// subscribes to via `wsService.on(type, handler)`. Pure functions — unit
// tested in src/tests/realtime.test.ts.

/** Event types components subscribe to through wsService. */
export type RealtimeEventType = "message:new" | "message:read" | "message:delivered" | "notification:new";

export interface RealtimeEvent {
  type: RealtimeEventType;
  /** messages: conversation id the row belongs to (undefined for notifications). */
  conversationId?: string;
  /** notifications: owner user id (undefined for messages). */
  userId?: string;
  /** The inserted row (already RLS-filtered by the server). */
  payload: Record<string, unknown>;
}

/** Table name → wsService event type (INSERT only). */
export const REALTIME_TABLE_EVENT: Record<string, RealtimeEventType> = {
  messages: "message:new",
  notifications: "notification:new",
};

/** Channel names used for the Postgres Changes subscriptions. */
export const REALTIME_CHANNELS = {
  messages: "karixo:changes:messages",
  notifications: "karixo:changes:notifications",
} as const;

export interface PostgresChangePayload {
  schema?: string;
  table?: string;
  eventType?: string;
  new?: Record<string, unknown> | null;
  old?: Record<string, unknown> | null;
}

/**
 * Map a raw Postgres Changes payload to a RealtimeEvent, or null when it is
 * not something components listen for. Read updates are invalidation-only.
 */
export function mapPostgresChange(change: PostgresChangePayload): RealtimeEvent | null {
  const table = change.table;
  if (!table) return null;
  const eventType = change.eventType;
  const row = change.new ?? {};
  if (table === "messages" && eventType === "UPDATE" && row.is_read === true && typeof row.conversation_id === "string") {
    return { type: "message:read", conversationId: row.conversation_id, payload: {} };
  }
  if (table === "messages" && eventType === "UPDATE" && typeof row.delivered_at === "string" && typeof row.conversation_id === "string") {
    return { type: "message:delivered", conversationId: row.conversation_id, payload: {} };
  }
  if (eventType !== "INSERT" && eventType !== "INSERT_COMMIT") return null;

  const type = REALTIME_TABLE_EVENT[table];
  if (!type) return null;

  return {
    type,
    conversationId: typeof row.conversation_id === "string" ? row.conversation_id : undefined,
    userId: typeof row.user_id === "string" ? row.user_id : undefined,
    payload: row,
  };
}
