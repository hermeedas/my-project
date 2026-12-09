// Private, explicitly enrolled read-only job. No secrets in argv and no
// unreviewed PG service files or PG* overrides inherited by libpq.
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { managedPgConfig } from './managed-postgres.mjs';
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from './managed-target.mjs';

function run(command, args, env, timeout, verifyList = false) {
  return new Promise((resolve, reject) => {
    let table = false, ledger = false, tail = '';
    const child = spawn(command, args, { env, timeout, killSignal: 'SIGKILL',
      stdio: ['ignore', verifyList ? 'pipe' : 'inherit', 'ignore'] });
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop().slice(-4096);
      for (const line of lines) {
        table ||= / TABLE DATA public users /.test(line);
        ledger ||= / TABLE DATA public _karixo_migrations /.test(line);
      }
    });
    child.once('error', reject);
    child.once('close', (code) => code === 0 && (!verifyList || (table && ledger)) ? resolve() : reject(new Error('backup subprocess failed')));
  });
}
let phase = 'configuration';
let workspace;
let client;
let snapshotConnectionLost = false;
try {
  const e = process.env;
  const id = parseManagedTargetId(e.KARIXO_MANAGED_TARGET_ID);
  const config = managedPgConfig(e.BACKUP_DATABASE_URL);
  if (e.KARIXO_ALLOW_BACKUP_CAPTURE !== 'YES' || e.NODE_TLS_REJECT_UNAUTHORIZED === '0' || !id ||
      !e.NODE_EXTRA_CA_CERTS || !matchesManagedEndpoint(config, e.KARIXO_MANAGED_TARGET_ENDPOINT) ||
      config.user !== e.KARIXO_BACKUP_ROLE || e.DATABASE_URL || e.MIGRATION_DATABASE_URL) throw new Error();
  if (!(await stat(e.NODE_EXTRA_CA_CERTS)).isFile()) throw new Error();
  phase = 'target';
  client = new pg.Client({ ...config, statement_timeout: 10_000 });
  client.on('error', () => { snapshotConnectionLost = true; });
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows: [target] } = await client.query(managedTargetQuery(id, config.database, config.user));
  const { rows: [role] } = await client.query(`SELECT NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb
    AND (NOT rolbypassrls OR $1) AND NOT rolreplication AND NOT pg_has_role(oid, 'pg_write_all_data', 'member')
    AND NOT EXISTS (SELECT 1 FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','drizzle','karixo_ops')
      AND (pg_has_role(c.relowner, 'member') OR has_table_privilege(c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_any_column_privilege(c.oid, 'INSERT,UPDATE'))) AS safe
    FROM pg_roles WHERE rolname = current_user`, [e.KARIXO_BACKUP_ALLOW_RLS_READ === 'YES']);
  if (!target?.matched || !role?.safe) throw new Error();
  const { rows: [{ snapshot }] } = await client.query('SELECT pg_catalog.pg_export_snapshot() AS snapshot');
  workspace = await mkdtemp(join(tmpdir(), 'karixo-backup-'));
  await chmod(workspace, 0o700);
  const archive = join(workspace, 'database.dump');
  phase = 'capture';
  const pgEnv = { PATH: e.PATH, HOME: workspace, LC_ALL: 'C', PGHOST: config.host, PGPORT: String(config.port),
    PGUSER: config.user, PGDATABASE: config.database, PGPASSWORD: config.password, PGSSLMODE: 'verify-full', PGOPTIONS: '-c default_transaction_read_only=on',
    PGSSLROOTCERT: e.NODE_EXTRA_CA_CERTS, PGCONNECT_TIMEOUT: '10', PGGSSENCMODE: 'disable' };
  // pg_dump leaves row_security OFF: missing policy/visibility must fail, not silently omit rows.
  await run('pg_dump', ['--no-password', '--format=custom', '--lock-wait-timeout=5s', `--snapshot=${snapshot}`,
    `--file=${archive}`, '--no-owner', '--no-acl'], pgEnv, 25 * 60_000);
  if (snapshotConnectionLost) throw new Error();
  await client.end(); client = undefined;
  phase = 'archive';
  await run('pg_restore', ['--list', archive], { PATH: e.PATH, HOME: workspace, LC_ALL: 'C' }, 30_000, true);
  // Decode the complete archive to /dev/null locally before publication; a
  // separate isolated replay/ACL drill is still required for release.
  await run('pg_restore', ['--file=/dev/null', archive], { PATH: e.PATH, HOME: workspace, LC_ALL: 'C' }, 25 * 60_000);
  phase = 'publication';
  await run('bash', [new URL('../deploy/backup/publish-backup.sh', import.meta.url).pathname, 'postgres', archive], {
    PATH: e.PATH, HOME: workspace, TMPDIR: workspace, LC_ALL: 'C',
    KARIXO_BACKUP_RCLONE_CONFIG: e.KARIXO_BACKUP_RCLONE_CONFIG, KARIXO_BACKUP_DESTINATION: e.KARIXO_BACKUP_DESTINATION,
    KARIXO_BACKUP_AGE_RECIPIENT: e.KARIXO_BACKUP_AGE_RECIPIENT,
  }, 25 * 60_000);
} catch (error) {
  // The phase says where it stopped and the code says why; neither can carry a
  // secret, and the message text stays out of operator-visible output. Node's
  // TLS/socket codes are longer than a SQLSTATE, so this keeps the uppercase
  // shape rather than libpq's 24-character limit.
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : 'unavailable';
  console.error(JSON.stringify({ component: 'backup', state: 'failed', phase, code }));
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => undefined);
  if (workspace) await rm(workspace, { recursive: true, force: true });
}
