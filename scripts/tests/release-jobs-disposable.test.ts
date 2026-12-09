import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { deliverOne, enqueueMaintenance, enqueueReleaseProbe, readQueueHealth, retryDeadProbe, writeWorkerHeartbeat } from '../release-jobs.mjs';

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
test('queue: transaction rollback, dedupe, parallel worker, retry/dead/recovery', { skip: !socket }, async () => {
  assert.match(socket!, /^\/tmp\/karixo-pg\.[a-zA-Z0-9]+\/sock$/);
  const pool = new pg.Pool({ host: socket, database: 'karixo_disposable', user: 'karixo_test', max: 4 });
  try {
    const proof = await pool.query("SELECT inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AS local");
    assert.equal(proof.rows[0].local, true);
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      await enqueueReleaseProbe(tx, 'probe:rollback1');
      await tx.query('ROLLBACK');
    } finally { tx.release(); }
    assert.equal(await deliverOne(pool), 'idle');
    const key = 'probe:parallel1';
    const first = await enqueueReleaseProbe(pool, key);
    assert.equal((await enqueueReleaseProbe(pool, key)).rowCount, 0);
    assert.deepEqual((await Promise.all([deliverOne(pool), deliverOne(pool)])).sort(), ['idle','succeeded']);
    assert.equal((await pool.query('SELECT 1 FROM release_job_receipts WHERE job_id=$1', [first.rows[0].id])).rowCount, 1);
    assert.equal((await retryDeadProbe(pool, key)).rowCount, 0);
    const retry = 'probe:retrying1';
    await enqueueReleaseProbe(pool, retry);
    // Only the disposable DB gets an injected handler failure.
    await pool.query('ALTER TABLE release_job_receipts ADD CONSTRAINT injected CHECK(false) NOT VALID');
    for (let n = 1; n <= 5; n++) {
      assert.equal(await deliverOne(pool), n === 5 ? 'dead' : 'retry');
      const { rows: [row] } = await pool.query('SELECT attempts, last_error_code, extract(epoch FROM (run_after - clock_timestamp())) AS wait FROM release_jobs WHERE dedupe_key=$1', [retry]);
      assert.equal(row.attempts, n); assert.equal(row.last_error_code, '23514'); assert(Number(row.wait) > 0);
      if (n < 5) {
        assert.equal(await deliverOne(pool), 'idle');
        await pool.query('UPDATE release_jobs SET run_after=now() WHERE dedupe_key=$1', [retry]);
      }
    }
    await pool.query('ALTER TABLE release_job_receipts DROP CONSTRAINT injected');
    assert.equal((await retryDeadProbe(pool, retry)).rowCount, 1);
    assert.equal(await deliverOne(pool), 'succeeded');
    assert.equal(await deliverOne(pool), 'idle');
  } finally { await pool.end(); }
});


test('Managed maintenance uses least-privilege role and commits the real jobs with queue receipts', {skip: !socket}, async () => {
  assert.match(socket!, /^\/tmp\/karixo-pg\.[a-zA-Z0-9]+\/sock$/);
  const config = {host:socket!,database:'karixo_worker_suite',user:'karixo_test'};
  const admin=new pg.Pool(config);
  const target='10000000-0000-4000-8000-000000000001';
  const { readFileSync } = await import('node:fs');
  const { managedTargetQuery } = await import('../managed-target.mjs');
  assert.equal(process.env.DATABASE_URL,undefined);
  process.env.DATABASE_URL=`postgresql://karixo_test@localhost/karixo_worker_suite?host=${socket}`;
  const { runMaintenanceEffect } = await import('../maintenance-handler').finally(()=>{delete process.env.DATABASE_URL;});
  const pool=new pg.Pool({...config,user:'worker_fixture',max:2,query_timeout:7000,statement_timeout:6000});
  try {
    const {rows:[bound]}=await admin.query("SELECT inet_server_addr() IS NULL AND current_setting('listen_addresses')='' isolated");
    assert.equal(bound.isolated,true);
    await admin.query(`CREATE ROLE karixo_worker NOLOGIN; CREATE ROLE worker_fixture LOGIN IN ROLE karixo_worker`);
    await admin.query(`INSERT INTO karixo_ops.managed_target(target_id,database_oid)
      SELECT $1,oid FROM pg_database WHERE datname=current_database()`,[target]);
    for (const statement of readFileSync('drizzle/pending/0043_platform_schema_health.sql','utf8').split('--> statement-breakpoint')) { if (statement.trim()) await admin.query(statement); }
    await admin.query(readFileSync('deploy/runflare/worker-grants.sql','utf8'));
    const proof=managedTargetQuery(target,config.database,'worker_fixture');
    assert.equal((await pool.query(proof.text,proof.values)).rows[0].matched,true);
    await assert.rejects(()=>enqueueMaintenance(pool,managedTargetQuery(target,config.database,'unexpected_role')));
    await admin.query(`INSERT INTO otp_challenges(phone,purpose,code_hash,created_at,expires_at) VALUES
      ('09000000031','login',repeat('a',64),now()-interval '3 days',now()-interval '2 days'),
      ('09000000032','login',repeat('b',64),now(),now()+interval '1 minute')`);
    assert.equal(await enqueueMaintenance(pool,proof),6);
    assert.equal(await enqueueMaintenance(pool,proof),0);
    // A failure after the effect must roll back both the actual cleanup and audit, not merely the receipt.
    const failure = async (tx:pg.PoolClient,kind:string) => { await runMaintenanceEffect(tx,kind); throw Error('fixture-only'); };
    await admin.query("UPDATE release_jobs SET run_after=CASE WHEN kind='otp_challenge_cleanup' THEN now()-interval '1 minute' ELSE now() END WHERE dedupe_key LIKE 'schedule:%'");
    assert.equal(await deliverOne(pool,proof,failure),'retry');
    assert.equal((await admin.query("SELECT count(*)::int n FROM otp_challenges WHERE phone='09000000031'")).rows[0].n,1);
    assert.equal((await admin.query("SELECT count(*)::int n FROM scheduled_runs WHERE trigger='worker'")).rows[0].n,0);
    const lock=await admin.connect();
    try {
      await lock.query("SELECT pg_advisory_lock(hashtext('karixo_managed_migrate'))");
      assert.equal(await deliverOne(pool,proof,runMaintenanceEffect),'busy');
    } finally { await lock.query("SELECT pg_advisory_unlock(hashtext('karixo_managed_migrate'))");lock.release(); }
    await admin.query("UPDATE release_jobs SET run_after=now() WHERE dedupe_key LIKE 'schedule:%'");
    for(let i=0;i<6;i++) assert.equal(await deliverOne(pool,proof,runMaintenanceEffect),'succeeded');
    assert.equal(await deliverOne(pool,proof,runMaintenanceEffect),'idle');
    assert.equal((await admin.query("SELECT count(*)::int n FROM scheduled_runs WHERE trigger='worker' AND success")).rows[0].n,6);
    assert.equal((await admin.query("SELECT count(*)::int n FROM otp_challenges WHERE phone='09000000031'")).rows[0].n,0);
    assert.equal((await admin.query("SELECT count(*)::int n FROM otp_challenges WHERE phone='09000000032'")).rows[0].n,1);
    await assert.rejects(pool.query('UPDATE public.payments SET status=status'),{code:'42501'});
    await assert.rejects(pool.query('DELETE FROM public.release_jobs'),{code:'42501'});
    await assert.rejects(pool.query('SELECT phone,code_hash FROM public.otp_challenges'),{code:'42501'});
    await assert.rejects(pool.query('SELECT token_hash FROM public.sessions'),{code:'42501'});
    const health=await readQueueHealth(pool); assert.deepEqual(health,{overdue:false,failed:false});
    await writeWorkerHeartbeat(pool,'a'.repeat(40),health);
    assert.equal((await admin.query('SELECT count(*)::int n FROM release_worker_heartbeat')).rows[0].n,1);
  } finally { await pool.end(); await admin.end(); }
});
