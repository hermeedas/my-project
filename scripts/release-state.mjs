import { readFileSync } from 'node:fs';
import { verifyCandidateIndexes } from './candidate-indexes.mjs';
import { inspectMigrationState, migrationChecksum } from './managed-migration-state.mjs';
import { countRbacChanges, hasRbacConflicts, inspectRbac } from './rbac-state.mjs';
import { rolePermissions } from '../src/core/auth/rbac.ts';

const drizzle = new URL('../drizzle/', import.meta.url);
const tags = JSON.parse(readFileSync(new URL('meta/_journal.json', drizzle), 'utf8')).entries.map(entry => entry.tag);
const sources = new Map(tags.map(tag => [tag, { sha256: migrationChecksum(readFileSync(new URL(`${tag}.sql`, drizzle), 'utf8')) }]));

/** Structural, read-only release checks; not evidence of functional provider, grant, or DR acceptance. */
export async function inspectReleaseState(db, { realtime = false, quota = false, managedRuntime = false } = {}) {
  const issues = [];
  const { rows: [schema] } = await db.query(`SELECT current_setting('transaction_read_only') = 'on' AS readonly,
    to_regclass('public._karixo_migrations') IS NOT NULL AS ledger,
    to_regclass('public._karixo_managed_migration_state') IS NOT NULL AS markers`);
  if (!schema?.readonly) throw new Error('RELEASE_REQUIRES_READ_ONLY_TRANSACTION');
  if (!schema.ledger) return { issues: ['LEDGER_MISSING'], legacyEntriesUnverified: 0 };
  const applied = new Set((await db.query('SELECT tag FROM public._karixo_migrations')).rows.map(row => row.tag));
  if (applied.size !== tags.length || tags.some(tag => !applied.has(tag))) issues.push('ACTIVE_LEDGER_NOT_CURRENT');
  const markers = schema.markers ? (await db.query('SELECT tag, sha256, completed_at FROM public._karixo_managed_migration_state')).rows : [];
  if (inspectMigrationState(markers, applied, sources) !== 'valid') issues.push('MANAGED_LEDGER_DRIFT');
  try { await verifyCandidateIndexes(db, { includePlatform: true }); }
  catch (error) {
    if (error?.code) throw error;
    issues.push('RELEASE_INDEXES_NOT_READY');
  }
  const rbac = await inspectRbac(db, rolePermissions);
  if (countRbacChanges(rbac) || hasRbacConflicts(rbac)) issues.push('RBAC_NOT_CURRENT');
  const { rows: [chat] } = await db.query(`WITH private_chat AS (
      SELECT relname, relrowsecurity AND NOT has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE')
        AND NOT COALESCE(has_table_privilege(to_regrole('anon')::oid, oid, 'SELECT, INSERT, UPDATE, DELETE'), false) AS protected
      FROM pg_catalog.pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'
        AND relname IN ('chat_participant_state','chat_hidden_messages','chat_presence_leases','chat_upload_reservations')
    ) SELECT
    (SELECT count(*) FROM private_chat WHERE relname <> 'chat_upload_reservations' AND protected) = 3 AND
    EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid = 'public.messages'::regclass AND relrowsecurity) AND
    EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.messages'::regclass AND attname='delivered_at' AND NOT attisdropped) AND
    EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='messages'
      AND policyname='messages_respect_personal_visibility' AND permissive='RESTRICTIVE' AND cmd='SELECT'
      AND 'authenticated'=ANY(roles) AND qual IN ('chat_message_visible_to_claim(id, conversation_id, created_at)',
        'public.chat_message_visible_to_claim(id, conversation_id, created_at)')) AS privacy,
    EXISTS (SELECT 1 FROM private_chat WHERE relname='chat_upload_reservations' AND protected) AS quota,
    (SELECT count(*)::int FROM pg_catalog.pg_publication_tables p JOIN pg_catalog.pg_publication cfg ON cfg.pubname = p.pubname
      WHERE p.pubname='supabase_realtime' AND p.schemaname='public' AND p.tablename IN ('messages','notifications')
        AND cfg.pubinsert AND cfg.pubupdate) AS published`);
  if (!chat.privacy) issues.push('CHAT_PRIVACY_NOT_READY');
  if (quota && !chat.quota) issues.push('CHAT_QUOTA_NOT_READY');
  if (realtime && chat.published !== 2) issues.push('REALTIME_PUBLICATION_NOT_READY');
  if (managedRuntime) {
    const { rows: [ops] } = await db.query(`SELECT
      to_regclass('public.release_jobs') IS NOT NULL AND to_regclass('public.release_job_receipts') IS NOT NULL
      AND to_regclass('public.direct_upload_intents') IS NOT NULL
      AND to_regclass('public.release_jobs_run_idx') IS NOT NULL
      AND coalesce(has_table_privilege(current_user,to_regclass('public.release_worker_heartbeat'),'SELECT'),false)
      AND NOT coalesce(has_table_privilege(current_user,to_regclass('public.release_worker_heartbeat'),'INSERT, UPDATE, DELETE'),true)
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND NOT (rolsuper OR rolbypassrls OR rolcreaterole))
      AND coalesce(pg_has_role(current_user,to_regrole('karixo_backend_api'),'USAGE'),false)
      AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='conversations' AND policyname='karixo_chat_conversations_select_backend' AND roles=ARRAY['karixo_backend_api']::name[] AND coalesce(qual,'') <> 'true')
      AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='messages' AND policyname='karixo_chat_messages_select_backend' AND roles=ARRAY['karixo_backend_api']::name[] AND coalesce(qual,'') <> 'true')
      AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename IN ('conversations','messages','chat_security_logs','chat_participant_state','chat_hidden_messages','chat_presence_leases','chat_upload_reservations') AND roles && ARRAY['karixo_runtime','karixo_backend_api']::name[] AND (coalesce(qual,'')='true' OR coalesce(with_check,'')='true'))
      AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='notifications' AND policyname='karixo_backend_notifications' AND roles=ARRAY['karixo_backend_api']::name[] AND qual='true' AND with_check='true')
      AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND coalesce(pg_has_role(oid,to_regrole('karixo_backend_api'),'MEMBER'),false))
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c INNER JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname='public' AND c.relname IN ('users','sessions','messages','notifications','stored_files','release_jobs','direct_upload_intents')
          AND pg_has_role(current_user,c.relowner,'MEMBER')) AS ok`);
    if (!ops?.ok) issues.push('MANAGED_RUNTIME_GRANTS_NOT_READY');
  }
  return { issues, legacyEntriesUnverified: applied.size - markers.length };
}
