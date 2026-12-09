import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { runtimePgConfig, safePgCode } from './managed-postgres.mjs';
import { managedTargetProof } from './managed-target.mjs';
import { deliverOne, enqueueMaintenance, enqueueReleaseProbe, readQueueHealth, retryDeadProbe, writeWorkerHeartbeat } from './release-jobs.mjs';

const controller = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => controller.abort());
const log = (event, other = {}) => console.log(JSON.stringify({ component: 'worker', event, ...other }));
async function run() {
  const injectedSha = process.env.KARIXO_RELEASE_SHA?.trim();
  const imageSha = process.env.KARIXO_MANAGED_RUNTIME === 'true'
    ? (await readFile('/app/image-release-sha', 'utf8')).trim()
    : null;
  if (imageSha && injectedSha && injectedSha !== imageSha) throw new Error('WORKER_IMAGE_MISMATCH');
  const sha = injectedSha || imageSha;
  if (sha) process.env.KARIXO_RELEASE_SHA = sha;
  if (process.env.KARIXO_MANAGED_RUNTIME === 'true' &&
      (!['verify-full', 'disable'].includes(process.env.DATABASE_SSL ?? '') || process.env.MIGRATION_DATABASE_URL)) {
    throw new Error('INVALID_WORKER_CONFIG');
  }
  // Share the Web runtime's explicit TLS/private-network policy. `disable` is
  // only accepted when the DSN agrees and the operator has chosen the private
  // network contract; NODE_TLS_REJECT_UNAUTHORIZED=0 is still rejected.
  const config = runtimePgConfig(process.env.DATABASE_URL ?? '', process.env);
  if (!/^[a-f0-9]{40}$/.test(sha ?? '') || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('INVALID_WORKER_CONFIG');
  }
  const proof = managedTargetProof(process.env, config);
  const pool = new pg.Pool({ ...config, max: 1, query_timeout: 7000, statement_timeout: 6000 });
  pool.on('error', (error) => log('idle_connection_lost', { code: safePgCode(error) }));
  try {
    if (!(await pool.query(proof.text, proof.values)).rows[0]?.matched) {
      throw new Error('WORKER_TARGET_NOT_APPROVED');
    }
    const { rows: [role] } = await pool.query(`SELECT NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND coalesce(pg_has_role(current_user,to_regrole('karixo_worker'),'USAGE'),false)
      AND d.datdba<>r.oid
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','karixo_ops') AND n.nspowner=r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('public','karixo_ops') AND c.relowner=r.oid)
      AND NOT has_database_privilege(current_user,current_database(),'CREATE')
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND CASE WHEN to_regnamespace('karixo_ops') IS NULL THEN true
        ELSE NOT has_schema_privilege(current_user,'karixo_ops','CREATE') END
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid
        AND m.roleid<>to_regrole('karixo_worker'))
      AND NOT has_table_privilege(current_user,'public.payments','INSERT, UPDATE, DELETE, TRUNCATE') AS safe
      FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=current_database()
      WHERE r.rolname=current_user`);
    if (!role?.safe) throw new Error('WORKER_ROLE_NOT_APPROVED');
    const [command, key, ...extra] = process.argv.slice(2);
    if (command) {
      if (!['enqueue-probe','retry-probe'].includes(command) || !key || extra.length) throw new Error('INVALID_WORKER_COMMAND');
      const result = await (command === 'enqueue-probe' ? enqueueReleaseProbe : retryDeadProbe)(pool, key);
      log(command, { changed: result.rowCount === 1 });
      return;
    }
    const { runMaintenanceEffect } = (await import('../worker-build/maintenance.cjs')).default;
    if (typeof runMaintenanceEffect !== 'function') throw new Error('MISSING_WORKER_BUNDLE');
    log('starting', { release: sha });
    let lastBeat = 0, lastSchedule = 0, lastReport = 0;
    while (!controller.signal.aborted) {
      try {
        if (Date.now() - lastSchedule >= 60000) { await enqueueMaintenance(pool, proof); lastSchedule = Date.now(); }
        if (controller.signal.aborted) break;
        const status = await deliverOne(pool, proof, runMaintenanceEffect);
        if (status === 'retry' || status === 'dead') log('delivery', { status });
        if (status !== 'busy' && Date.now() - lastBeat >= 10000) {
          const health = await readQueueHealth(pool);
          await writeWorkerHeartbeat(pool, sha, health); lastBeat = Date.now();
          if (Date.now() - lastReport >= 60000) { log('queue_health', health); lastReport = Date.now(); }
        }
      } catch (error) { log('temporarily_unavailable', { code: safePgCode(error) }); }
      await delay(1000, undefined, { signal: controller.signal }).catch((error) => { if (error.name !== 'AbortError') throw error; });
    }
    log('stopped');
  } finally { await pool.end(); }
}
run().catch((error) => { log('startup_failed', { code: safePgCode(error) }); process.exitCode = 1; });
