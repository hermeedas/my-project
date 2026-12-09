// Catalog check for the approved candidate indexes; never executes DDL.
const platform = {
  idx_settlements_approved_by: ["settlements", "approved_by"],
  idx_agent_audit_action_type: ["agent_audit_logs", "action_type"],
  idx_agent_audit_status: ["agent_audit_logs", "status"],
  idx_agent_audit_created_at: ["agent_audit_logs", "created_at"],
  idx_bookings_user_id: ["bookings", "user_id"],
  idx_slot_reservations_specialist_id: ["slot_reservations", "specialist_id"],
};
const chat = {
  idx_messages_thread_history: ["messages", "conversation_id, created_at DESC, id DESC"],
  idx_messages_thread_unread: ["messages", "conversation_id, sender_id", " WHERE (is_read = false)"],
  idx_conversations_customer_inbox: ["conversations", "customer_id, updated_at DESC, id DESC"],
  idx_conversations_specialist_inbox: ["conversations", "specialist_id, updated_at DESC, id DESC"],
  idx_conversations_booking_lookup: ["conversations", "booking_id"],
};

export async function verifyCandidateIndexes(client, { includePlatform = false, allowMissing = false } = {}) {
  const expected = includePlatform ? { ...platform, ...chat } : chat;
  const { rows } = await client.query(`SELECT c.relname AS name,
      i.indisvalid AND i.indisready AND i.indislive AS usable, pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_catalog.pg_index i ON i.indexrelid=c.oid
    WHERE n.nspname='public' AND c.relname=ANY($1::text[])`, [Object.keys(expected)]);
  const actual = new Map(rows.map((row) => [row.name, row]));
  for (const [name, [table, columns, predicate = ""]] of Object.entries(expected)) {
    const index = actual.get(name);
    if (!index && allowMissing) continue;
    const definition = `CREATE INDEX ${name} ON public.${table} USING btree (${columns})${predicate}`;
    if (!index || index.usable !== true || index.definition !== definition) throw new Error(`Candidate index missing, invalid or wrong definition: ${name}`);
  }
  return { present: actual.size, expected: Object.keys(expected).length };
}
