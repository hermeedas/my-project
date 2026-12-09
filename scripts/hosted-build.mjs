import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { getRealtimeEndpoint } from '../src/core/realtime/endpoint.ts';
import { checkManagedAuth } from './check-managed-auth.mjs';
import { managedPgConfig, safePgCode } from './managed-postgres.mjs';
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from './managed-target.mjs';
import { inspectReleaseState } from './release-state.mjs';

const previewContexts = new Set(['deploy-preview', 'branch-deploy']);

export function hostedSettings(env) {
  if (previewContexts.has(env.CONTEXT)) return { context: 'preview' };
  if (env.CONTEXT !== 'production') throw new Error('HOSTED_CONTEXT_REQUIRED');
  const id = parseManagedTargetId(env.KARIXO_MANAGED_TARGET_ID);
  if (!id || env.DATABASE_SSL !== 'verify-full' || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('MANAGED_TLS_AND_TARGET_REQUIRED');
  let config;
  try { config = managedPgConfig(env.DATABASE_URL ?? ''); }
  catch { throw new Error('MANAGED_DATABASE_CONFIG_INVALID'); }
  if (!matchesManagedEndpoint(config, env.KARIXO_MANAGED_TARGET_ENDPOINT)) throw new Error('MANAGED_ENDPOINT_MISMATCH');
  const auth = checkManagedAuth({ ...env, NODE_ENV: 'production' });
  if (auth.status !== 'configuration_ok') throw new Error(`MANAGED_AUTH_CONFIG_INVALID: ${auth.issues.join(',')}`);
  const realtime = env.NEXT_PUBLIC_REALTIME_ENABLED === 'true';
  if (realtime && (!getRealtimeEndpoint(env.NEXT_PUBLIC_SUPABASE_URL) || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
      (env.SUPABASE_JWT_SECRET?.trim().length ?? 0) < 16)) throw new Error('MANAGED_REALTIME_CONFIG_INVALID');
  return { context: 'production', config, proof: managedTargetQuery(id, config.database, config.user),
    realtime, managedRuntime: env.KARIXO_MANAGED_RUNTIME === 'true', quota: env.CHAT_UPLOAD_QUOTA_ENABLED === 'true' };
}

const toolchain = new Set(['PATH', 'HOME', 'TMPDIR', 'CI', 'LANG', 'LC_ALL', 'TZ', 'CONTEXT',
  'SEO_CANONICAL_ORIGIN']);

export function isolatedBuildEnv(env, work, context) {
  const entries = Object.entries(env).filter(([key]) => toolchain.has(key) || key.startsWith('NEXT_PUBLIC_'));
  const out = Object.fromEntries(entries);
  out.NODE_ENV = 'production';
  out.NEXT_TELEMETRY_DISABLED = '1';
  out.DATABASE_URL = `postgresql://karixo_build@localhost/build_only?host=${encodeURIComponent(work)}`;
  out.DATABASE_SSL = 'false';
  out.NEXT_PUBLIC_USE_MOCK_API = 'false';
  if (context === 'preview') {
    out.NEXT_PUBLIC_REALTIME_ENABLED = 'false';
    delete out.NEXT_PUBLIC_SUPABASE_URL;
    delete out.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  }
  return out;
}

async function verify(settings) {
  const db = new pg.Client(settings.config);
  try {
    await db.connect();
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL search_path = pg_catalog, public; SET LOCAL statement_timeout = '15s'; SET LOCAL lock_timeout = '5s'");
    if ((await db.query(settings.proof)).rows[0]?.matched !== true) return { issues: ['MANAGED_TARGET_REFUSED'] };
    if ((await db.query('SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = CURRENT_USER')).rows[0]?.rolsuper !== false) {
      return { issues: ['MANAGED_RUNTIME_ROLE_TOO_PRIVILEGED'] };
    }
    if ((await db.query("SELECT pg_try_advisory_xact_lock_shared(hashtext('karixo_managed_migrate')) AS acquired")).rows[0]?.acquired !== true) {
      return { issues: ['MANAGED_MIGRATION_IN_PROGRESS'] };
    }
    return await inspectReleaseState(db, settings);
  } finally { await db.end().catch(() => {}); }
}

function noDotenv() {
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    try { lstatSync(file); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw new Error('HOSTED_DOTENV_FORBIDDEN');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.length === 1 && args[0] === '--check';
  if (args.length && !checkOnly) throw new Error('HOSTED_ARGUMENTS_FORBIDDEN');
  noDotenv();
  const settings = hostedSettings(process.env);
  if (checkOnly && settings.context !== 'production') throw new Error('HOSTED_CHECK_REQUIRES_PRODUCTION_CONTEXT');
  if (settings.context === 'production') {
    let result;
    try { result = await verify(settings); }
    catch (error) { throw new Error(`MANAGED_RELEASE_CHECK_FAILED (${safePgCode(error)})`); }
    console.log(JSON.stringify({ check: 'read_only_release_catalog', ...result }));
    if (result.issues.length) throw new Error('MANAGED_RELEASE_BLOCKED');
    if (checkOnly) return;
  }
  // This fresh socket directory has no PostgreSQL server. Build subprocesses
  // do not inherit the runtime DSN, provider credentials or managed marker.
  const work = mkdtempSync(join(tmpdir(), 'karixo-build.'));
  try {
    const result = spawnSync('npm', ['run', 'build'], { env: isolatedBuildEnv(process.env, work, settings.context), stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('[hosted-build]', /^[A-Z_]+(?:: [A-Z_,]+| \([A-Z0-9_a-z]+\))?$/.test(error.message) ? error.message : 'BUILD_PRECHECK_FAILED');
    process.exitCode = 1;
  });
}
