#!/usr/bin/env node
// One-time, explicitly confirmed enrollment for the managed readiness marker.
// This is intentionally separate from ordinary Release: environment variables
// alone must never manufacture trust in the database they point at.
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { runtimePgConfig } from './managed-postgres.mjs';
import { matchesManagedEndpoint, parseManagedTargetId } from './managed-target.mjs';

const log = (event, extra = {}) => console.log(JSON.stringify({ component: 'managed_target', event, ...extra }));

export function enrollmentSettings(env = process.env) {
  if (env.NODE_ENV !== 'production' || env.CONTEXT !== 'production' || env.KARIXO_MANAGED_RUNTIME !== 'true') {
    throw new Error('PRODUCTION_MANAGED_RUNTIME_REQUIRED');
  }
  const rawUrl = env.MIGRATION_DATABASE_URL?.trim();
  const targetId = parseManagedTargetId(env.KARIXO_MANAGED_TARGET_ID);
  const endpoint = env.KARIXO_MANAGED_TARGET_ENDPOINT?.trim();
  if (!rawUrl || !targetId || !endpoint) throw new Error('MIGRATOR_DSN_AND_TARGET_REQUIRED');
  if (env.KARIXO_MANAGED_TARGET_ENROLL_CONFIRM !== `ENROLL:${targetId}`) {
    throw new Error('TARGET_ENROLL_CONFIRMATION_REQUIRED');
  }
  if (!['verify-full', 'disable'].includes((env.DATABASE_SSL ?? '').trim().toLowerCase())) {
    throw new Error('DATABASE_SSL_POLICY_REQUIRED');
  }

  let config;
  try {
    config = runtimePgConfig(rawUrl, env);
  } catch {
    throw new Error('MIGRATION_CONNECTION_POLICY_REJECTED');
  }
  if (config.user !== 'karixo_migrator') throw new Error('MIGRATOR_ROLE_REQUIRED');
  if (!matchesManagedEndpoint(config, endpoint)) throw new Error('TARGET_ENDPOINT_MISMATCH');
  return { config, targetId };
}

/** Insert the marker once; an exact repeat is a no-op, a different target fails closed. */
export async function enrollManagedTarget(client, targetId) {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '3s'");
    await client.query('LOCK TABLE karixo_ops.managed_target IN EXCLUSIVE MODE');
    const { rows: [identity] } = await client.query(`SELECT current_database() AS database,
      current_user AS role,
      pg_is_in_recovery() AS in_recovery,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,
      (SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication
         FROM pg_roles WHERE rolname=current_user) AS privileged,
      (SELECT n.nspowner = r.oid AND c.relowner = r.oid
         FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid
         JOIN pg_roles r ON r.rolname=current_user
        WHERE n.nspname='karixo_ops' AND c.relname='managed_target' AND c.relkind='r') AS owns_marker`);
    if (identity?.role !== 'karixo_migrator' || identity.in_recovery || identity.privileged !== false || identity.owns_marker !== true) {
      throw new Error('MIGRATOR_IDENTITY_NOT_APPROVED');
    }

    const { rows } = await client.query(`SELECT target_id::text AS target_id, database_oid::text AS database_oid
      FROM karixo_ops.managed_target`);
    if (rows.length > 1) throw new Error('TARGET_MARKER_CARDINALITY_INVALID');
    if (rows.length === 1) {
      if (rows[0].target_id !== targetId || rows[0].database_oid !== identity.database_oid) {
        throw new Error('TARGET_MARKER_ALREADY_ENROLLED');
      }
      await client.query('COMMIT');
      return { enrolled: false };
    }

    const inserted = await client.query(`INSERT INTO karixo_ops.managed_target(singleton,target_id,database_oid)
      SELECT true,$1::uuid,oid FROM pg_database WHERE datname=current_database()
      RETURNING target_id::text AS target_id,database_oid::text AS database_oid`, [targetId]);
    if (inserted.rowCount !== 1 || inserted.rows[0].target_id !== targetId || inserted.rows[0].database_oid !== identity.database_oid) {
      throw new Error('TARGET_MARKER_INSERT_FAILED');
    }
    await client.query('COMMIT');
    return { enrolled: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function main() {
  let client;
  try {
    const { config, targetId } = enrollmentSettings(process.env);
    client = new pg.Client({ ...config, query_timeout: 5000, statement_timeout: 5000 });
    await client.connect();
    const result = await enrollManagedTarget(client, targetId);
    log(result.enrolled ? 'enrolled' : 'already_enrolled');
  } catch (error) {
    const code = typeof error?.message === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.message)
      ? error.message : 'ENROLLMENT_FAILED';
    console.error(JSON.stringify({ component: 'managed_target', event: 'enrollment_blocked', reason: code }));
    process.exitCode = 2;
  } finally {
    await client?.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
