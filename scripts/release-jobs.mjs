import { safePgCode } from './managed-postgres.mjs';

export function enqueueReleaseProbe(tx, key) {
  if (typeof key !== 'string' || !/^probe:[a-z0-9][a-z0-9_-]{7,95}$/.test(key)) throw new Error('INVALID_JOB_KEY');
  // Use the caller's transaction as an outbox. Conflict does not reset a
  // completed/dead job or alter its delivery time.
  return tx.query(`INSERT INTO public.release_jobs(kind, dedupe_key) VALUES ('release_probe',$1)
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key]);
}

// Use text/values for repeated attestation: pg may mutate QueryConfig callbacks
// in a pool built with query_timeout. Never reuse that config as a driver argument.
// Epoch buckets are computed by PostgreSQL so every replica sees the same UTC slot.
// Resume with the current bucket only; bounded handlers do not need old ticks replayed.
export async function enqueueMaintenance(pool, proof) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query('BEGIN');
    if (proof && !(await tx.query(proof.text,proof.values)).rows[0]?.matched) throw new Error('WORKER_TARGET_NOT_APPROVED');
    if (!(await tx.query("SELECT pg_try_advisory_xact_lock_shared(hashtext('karixo_managed_migrate')) ok")).rows[0].ok) {
      await tx.query('COMMIT'); return 0;
    }
    const result = await tx.query(`WITH tick AS (SELECT floor(extract(epoch FROM statement_timestamp()))::bigint epoch)
      INSERT INTO public.release_jobs(kind,dedupe_key)
        SELECT kind, 'schedule:'||kind||':'||(tick.epoch / period)::text FROM tick CROSS JOIN (VALUES
          ('auto_release',3600),('otp_challenge_cleanup',3600),('slot_reservation_cleanup',3600),
          ('request_expiry',86400),('retention_cleanup',86400),('retention_cleanup_heavy',86400)
        ) AS plans(kind,period) ON CONFLICT (dedupe_key) DO NOTHING`);
    await tx.query('COMMIT'); return result.rowCount;
  } catch (error) { discard = true; await tx.query('ROLLBACK').catch(() => {}); throw error; }
  finally { tx.release(discard); }
}

export async function deliverOne(pool, proof, maintenance) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query('BEGIN');
    await tx.query("SET LOCAL statement_timeout = '5s'");
    if (proof && !(await tx.query(proof.text,proof.values)).rows[0]?.matched) throw new Error("WORKER_TARGET_NOT_APPROVED");
    if (!(await tx.query("SELECT pg_try_advisory_xact_lock_shared(hashtext('karixo_managed_migrate')) ok")).rows[0].ok) {
      await tx.query('COMMIT'); return 'busy';
    }
    const { rows: [job] } = await tx.query(`SELECT id, kind, attempts FROM public.release_jobs
      WHERE status='pending' AND run_after <= clock_timestamp() AND ($1::boolean OR kind='release_probe')
      ORDER BY run_after,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [!!maintenance]);
    if (!job) { await tx.query('COMMIT'); return 'idle'; }
    if (job.kind !== 'release_probe' && !(await tx.query("SELECT pg_try_advisory_xact_lock(hashtext('karixo_managed_maintenance')) ok")).rows[0].ok) {
      await tx.query('COMMIT'); return 'busy';
    }
    await tx.query('SAVEPOINT effect');
    let outcome = 'succeeded';
    try {
      if (job.kind !== 'release_probe') await maintenance(tx, job.kind);
      // DB-only handler. The receipt and completion commit atomically. Never
      // put an external payment or SMS here without provider reconciliation.
      await tx.query(`INSERT INTO public.release_job_receipts(job_id) VALUES ($1) ON CONFLICT (job_id) DO NOTHING`, [job.id]);
      await tx.query(`UPDATE public.release_jobs SET status='succeeded', attempts=attempts+1,
        completed_at=clock_timestamp(),last_error_code=NULL WHERE id=$1`, [job.id]);
    } catch (error) {
      await tx.query('ROLLBACK TO SAVEPOINT effect');
      const attempts = job.attempts + 1;
      outcome = attempts === 5 ? 'dead' : 'retry';
      await tx.query(`UPDATE public.release_jobs SET status=$2, attempts=$3, last_error_code=$4,
        run_after=clock_timestamp()+make_interval(secs => $5), completed_at=CASE WHEN $2='dead' THEN clock_timestamp() ELSE NULL END
        WHERE id=$1`, [job.id, attempts === 5 ? 'dead' : 'pending', attempts, safePgCode(error), 5 * 2 ** (attempts - 1)]);
    }
    await tx.query('COMMIT');
    return outcome;
  } catch (error) {
    discard = true;
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { tx.release(discard); }
}

export async function writeWorkerHeartbeat(pool, sha, health = { overdue: false, failed: false }) {
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha)) throw new Error('INVALID_RELEASE_SHA');
  await pool.query(`INSERT INTO public.release_worker_heartbeat(singleton,release_sha,seen_at,queue_overdue,queue_recent_failure) VALUES (true,$1,clock_timestamp(),$2,$3)
    ON CONFLICT(singleton) DO UPDATE SET release_sha=excluded.release_sha, seen_at=excluded.seen_at,
      queue_overdue=excluded.queue_overdue, queue_recent_failure=excluded.queue_recent_failure`, [sha, health.overdue, health.failed]);
}

export async function readQueueHealth(pool) {
  const { rows: [row] } = await pool.query(`SELECT
    EXISTS (SELECT 1 FROM public.release_jobs WHERE status='pending' AND run_after<now()-interval '10 minutes') AS overdue,
    EXISTS (SELECT 1 FROM public.release_jobs WHERE status='dead' AND completed_at>now()-interval '24 hours') AS failed`);
  return { overdue: row.overdue, failed: row.failed };
}

// Explicit recovery for an operator; never deletes a receipt or replays success.
export function retryDeadProbe(tx, key) {
  return tx.query(`UPDATE public.release_jobs SET status='pending', attempts=0, last_error_code=NULL, completed_at=NULL,
    run_after=clock_timestamp() WHERE kind='release_probe' AND dedupe_key=$1 AND status='dead'
    AND NOT EXISTS (SELECT 1 FROM public.release_job_receipts r WHERE r.job_id=release_jobs.id) RETURNING id`, [key]);
}
