import { NextRequest } from 'next/server';
import { timingSafeEqual, createHash } from 'node:crypto';
import { pool } from '@/db';
import { configuredS3Provider, isS3WriteProvider } from '@/services/storage/arvan-s3';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const digest = (s: string) => createHash('sha256').update(s).digest();
export async function GET(req: NextRequest) {
  const secret = process.env.KARIXO_HEALTH_TOKEN;
  const auth = req.headers.get('authorization');
  if (process.env.KARIXO_MANAGED_RUNTIME !== 'true' || !secret || secret.length < 32 || !auth || auth.length > 512 || !timingSafeEqual(digest(`Bearer ${secret}`), digest(auth))) {
    return Response.json({ ok: false }, { status: 404, headers });
  }
  const release = process.env.KARIXO_RELEASE_SHA;
  const [storage, state] = await Promise.all([
    Promise.resolve().then(() => isS3WriteProvider(process.env.STORAGE_PROVIDER) && configuredS3Provider().ready()).catch(() => false),
    pool.query(`SELECT h.seen_at IS NOT NULL AS worker, h.queue_overdue AS overdue, h.queue_recent_failure AS failed
      FROM (SELECT 1) AS one LEFT JOIN public.release_worker_heartbeat h
        ON h.release_sha=$1 AND h.seen_at > clock_timestamp() - interval '40 seconds'`, [release])
      .then(({ rows }) => rows[0] as { worker: boolean; overdue: boolean|null; failed: boolean|null }).catch(() => null),
  ]);
  const queue = state?.worker ? { overdue: state.overdue, recentFailure: state.failed } : null;
  const ok = !!state?.worker && storage && !queue?.overdue && !queue?.recentFailure;
  return Response.json({ ok, database: !!state, storage, worker: !!state?.worker, queue, release,
    pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } }, { status: ok ? 200 : 503, headers });
}
