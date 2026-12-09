#!/usr/bin/env node
// Explicit operator action: provision/rotate the RLS HMAC key without putting
// it in SQL history, argv, logs, or the runtime database role.
import crypto from 'node:crypto';
import pg from 'pg';
import { rlsProvisioningPgConfig } from './rls-provisioning-connection.mjs';

const secretHex = process.env.DATABASE_RLS_CONTEXT_SECRET;
const migrationUrl = process.env.MIGRATION_DATABASE_URL;
const runtimeUrl = process.env.DATABASE_URL;
if (process.env.RLS_KEY_PROVISION_CONFIRM !== 'YES' || !migrationUrl || !runtimeUrl || !/^[a-fA-F0-9]{64}$/.test(secretHex || '')) {
  console.error('Refused: require MIGRATION_DATABASE_URL, DATABASE_URL, a 256-bit DATABASE_RLS_CONTEXT_SECRET, and RLS_KEY_PROVISION_CONFIRM=YES');
  process.exit(2);
}
let config;
try {
  config = await rlsProvisioningPgConfig(process.env);
} catch {
  console.error('Refused: invalid PostgreSQL provisioning policy, target, or role configuration');
  process.exit(2);
}

const client = new pg.Client(config);
try {
  await client.connect();
  await client.query('BEGIN');
  const { rows: [identity] } = await client.query(`
    SELECT r.rolsuper, r.rolbypassrls,
      n.nspowner = r.oid AS owns_private_schema,
      c.relowner = r.oid AS owns_key_table,
      has_table_privilege('karixo_runtime','karixo_private.rls_signing_key','SELECT') AS runtime_can_read,
      has_table_privilege('karixo_runtime','karixo_private.rls_signing_key','UPDATE') AS runtime_can_update,
      has_function_privilege('karixo_runtime','public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text)','EXECUTE') AS runtime_can_set,
      has_function_privilege('karixo_runtime','public.karixo_rls_user_id()','EXECUTE') AS runtime_can_read_scoped_subject
    FROM pg_catalog.pg_roles r
    JOIN pg_catalog.pg_namespace n ON n.nspname='karixo_private'
    JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname='rls_signing_key'
    WHERE r.rolname=current_user`);
  if (!identity || identity.rolsuper || identity.rolbypassrls || !identity.owns_private_schema || !identity.owns_key_table ||
      identity.runtime_can_read || identity.runtime_can_update || !identity.runtime_can_set || !identity.runtime_can_read_scoped_subject) {
    throw new Error('PROVISIONING_ROLE_OR_GRANT_CONTRACT_FAILED');
  }
  const { rows: [existing] } = await client.query('SELECT secret FROM karixo_private.rls_signing_key WHERE singleton=true FOR UPDATE');
  const newKey = Buffer.from(secretHex, 'hex');
  if (existing && !crypto.timingSafeEqual(existing.secret, newKey)) {
    if (process.env.RLS_KEY_ROTATION_CONFIRM !== 'YES' || process.env.RLS_KEY_ROTATION_WINDOW_APPROVED !== 'YES') {
      throw new Error('KEY_ROTATION_REQUIRES_SEPARATE_APPROVAL_AND_QUIET_WINDOW');
    }
  }
  await client.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret,updated_at)
    VALUES(true,$1,clock_timestamp()) ON CONFLICT(singleton) DO UPDATE
      SET secret=excluded.secret,updated_at=excluded.updated_at`, [newKey]);
  const { rows: [check] } = await client.query(`SELECT octet_length(secret)=32 AS valid,
    has_table_privilege('karixo_runtime','karixo_private.rls_signing_key','SELECT')=false AS hidden
    FROM karixo_private.rls_signing_key WHERE singleton=true`);
  if (!check?.valid || !check?.hidden) throw new Error('KEY_PROVISIONING_POSTCONDITION_FAILED');
  await client.query('COMMIT');
  console.log('RLS context key provisioned; value and target credentials were not logged.');
} catch {
  await client.query('ROLLBACK').catch(() => {});
  console.error('RLS context key provisioning refused or failed; sensitive database details are intentionally suppressed.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
