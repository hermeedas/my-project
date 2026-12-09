// End-to-end rehearsal: migrate an existing single-owner schema, force a
// bounded lock timeout, confirm the legacy app still works, resume adoption,
// then verify data/ACL/Realtime behavior after cutover. This launches an
// isolated embedded PostgreSQL cluster; it never touches DATABASE_URL.
//
// Run explicitly with: node --test scripts/tests/adopt-runflare.integration.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import test from "node:test";
import pg from "pg";
import { activeMigrationCount } from "./active-migration-count.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const platform = process.platform === "linux" ? `linux-${process.arch}` : process.platform === "darwin" ? `darwin-${process.arch}` : "";
const bundledPgBin = platform ? join(root, "node_modules", "@embedded-postgres", platform, "native", "bin") : "";
const pgBin = process.env.KARIXO_TEST_PG_BIN || bundledPgBin;
const canRun = process.getuid?.() !== 0 && ["initdb", "pg_ctl", "postgres"].every(name => existsSync(join(pgBin, name)));

async function freePort() {
  const server = createServer();
  await new Promise((resolvePromise, reject) => server.listen(0, "127.0.0.1", resolvePromise).once("error", reject));
  const { port } = server.address();
  await new Promise(resolvePromise => server.close(resolvePromise));
  return port;
}

let fixtureEnv = process.env;

function run(command, args, options = {}) {
  const { env, ...spawnOptions } = options;
  const result = spawnSync(command, args, {
    encoding: "utf8", timeout: 180_000, ...spawnOptions,
    env: { ...fixtureEnv, ...env },
  });
  if (result.error) throw result.error;
  return result;
}

function sqlId(value) { return `"${value.replaceAll('"', '""')}"`; }

test("existing single-owner PostgreSQL adoption is resumable and preserves service data", { skip: !canRun }, async () => {
  const work = mkdtempSync(join(tmpdir(), "karixo-adopt-existing."));
  const dataDir = join(work, "data");
  const nativeDir = resolve(pgBin, "..");
  const packageDir = resolve(nativeDir, "..");
  const compatibilityLibDir = join(work, "pg-compat-lib");
  mkdirSync(compatibilityLibDir, { mode: 0o700 });
  const symlinkManifest = join(nativeDir, "pg-symlinks.json");
  if (existsSync(symlinkManifest)) {
    for (const { source, target } of JSON.parse(readFileSync(symlinkManifest, "utf8"))) {
      const sourcePath = resolve(packageDir, source);
      const targetPath = join(compatibilityLibDir, target.split("/").at(-1));
      if (existsSync(sourcePath) && !existsSync(targetPath)) symlinkSync(sourcePath, targetPath);
    }
  }
  fixtureEnv = {
    ...process.env,
    LD_LIBRARY_PATH: [compatibilityLibDir, join(nativeDir, "lib"), process.env.LD_LIBRARY_PATH]
      .filter(Boolean).join(":"),
  };
  const logFile = join(work, "postgres.log");
  const port = await freePort();
  const database = "karixo_existing_security_test";
  const legacyRole = "karixo_legacy_test";
  const dbaUrl = `postgresql://postgres@127.0.0.1:${port}/${database}`;
  const legacyUrl = `postgresql://${legacyRole}@127.0.0.1:${port}/${database}`;
  const adminUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
  let serverStarted = false;
  let admin;
  let legacy;
  let runtime;
  let authenticated;
  let blocker;
  try {
    let result = run(join(pgBin, "initdb"), ["-D", dataDir, "-U", "postgres", "--auth=trust", "--no-locale", "--encoding=UTF8"]);
    assert.equal(result.status, 0, result.stderr);
    result = run(join(pgBin, "pg_ctl"), ["-D", dataDir, "-l", logFile, "-w", "-t", "30", "-o", `-h 127.0.0.1 -p ${port} -c max_connections=80`, "start"]);
    assert.equal(result.status, 0, result.stderr);
    serverStarted = true;

    admin = new pg.Client(adminUrl);
    await admin.connect();
    await admin.query("CREATE ROLE karixo_legacy_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
    await admin.query("CREATE ROLE karixo_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
    await admin.query("CREATE ROLE karixo_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
    await admin.query("CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
    await admin.query(`CREATE DATABASE ${sqlId(database)} OWNER ${sqlId(legacyRole)}`);
    await admin.query(`ALTER ROLE ${sqlId(legacyRole)} PASSWORD 'legacy-fixture'`);
    await admin.query("ALTER ROLE karixo_runtime PASSWORD 'runtime-fixture'");
    await admin.query("ALTER ROLE karixo_migrator PASSWORD 'migrator-fixture'");
    await admin.end();
    admin = null;

    legacy = new pg.Client(legacyUrl);
    await legacy.connect();
    await legacy.query("ALTER SCHEMA public OWNER TO karixo_legacy_test");
    await legacy.end();
    legacy = null;

    result = run(process.execPath, ["scripts/migrate.mjs"], {
      cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: legacyUrl },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout.slice(-6000));
    assert.match(result.stdout, new RegExp(`applied ${activeMigrationCount} migration\\(s\\) successfully`));

    legacy = new pg.Client(legacyUrl);
    await legacy.connect();
    await legacy.query(`INSERT INTO public.users(id,phone,role) VALUES
      ('adopt_customer','+37060000001','client'),('adopt_other','+37060000002','client'),('adopt_specialist','+37060000003','specialist')`);
    await legacy.query("INSERT INTO public.specialist_profiles(id,user_id) VALUES ('adopt_profile','adopt_specialist')");
    await legacy.query(`INSERT INTO public.conversations(id,customer_id,specialist_id) VALUES
      ('adopt_customer_conv','adopt_customer','adopt_profile'),('adopt_other_conv','adopt_other','adopt_profile')`);
    await legacy.query(`INSERT INTO public.messages(conversation_id,sender_id,content) VALUES
      ('adopt_customer_conv','adopt_customer','customer'),('adopt_other_conv','adopt_other','other')`);
    await legacy.query("INSERT INTO public.notifications(user_id,title) VALUES ('adopt_customer','customer'),('adopt_other','other')");
    const before = (await legacy.query(`SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM conversations) AS conversations,
      (SELECT count(*)::int FROM messages) AS messages,
      (SELECT count(*)::int FROM notifications) AS notifications`)).rows[0];
    await legacy.end();
    legacy = null;

    // Hold the migration ledger table. The adoption must stop on the
    // low lock_timeout; the old role keeps working and no row data is changed.
    blocker = new pg.Client(dbaUrl);
    await blocker.connect();
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE public._karixo_migrations IN ACCESS EXCLUSIVE MODE");
    result = run(process.execPath, ["scripts/adopt-runflare-postgres.mjs"], {
      cwd: root,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", DATABASE_SSL: "false",
        KARIXO_ADOPTION_DBA_DATABASE_URL: dbaUrl,
        KARIXO_ADOPTION_LEGACY_ROLE: legacyRole,
        KARIXO_ADOPTION_CONFIRM_DATABASE: database,
      },
    });
    assert.notEqual(result.status, 0, "a held lock must fail fast rather than wait indefinitely");
    assert.match(result.stderr, /55P03|lock_not_available/);
    legacy = new pg.Client(legacyUrl);
    await legacy.connect();
    assert.equal((await legacy.query("SELECT count(*)::int FROM public.messages")).rows[0].count, 2,
      "legacy service reads still work after a safe early stop");
    await legacy.end();
    runtime = new pg.Client(`postgresql://karixo_runtime:runtime-fixture@127.0.0.1:${port}/${database}`);
    await runtime.connect();
    // 0102 made `users` fail-closed for an unbound connection, so reading it is
    // no longer evidence that the runtime LOGIN survived an early stop. Probe a
    // relation the runtime role is entitled to read without an identity.
    const earlyProbe = await runtime.query("SELECT count(*)::int AS n FROM public.provinces");
    assert.equal(typeof earlyProbe.rows[0].n, "number",
      "the existing runtime LOGIN remains available during a safe early stop");
    await runtime.end();
    runtime = null;
    legacy = null;
    await blocker.query("ROLLBACK");
    await blocker.end();
    blocker = null;

    result = run(process.execPath, ["scripts/adopt-runflare-postgres.mjs"], {
      cwd: root,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", DATABASE_SSL: "false",
        KARIXO_ADOPTION_DBA_DATABASE_URL: dbaUrl,
        KARIXO_ADOPTION_LEGACY_ROLE: legacyRole,
        KARIXO_ADOPTION_CONFIRM_DATABASE: database,
      },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /"event":"ownership_ready"/);
    const aclProbe = new pg.Client(dbaUrl);
    await aclProbe.connect();
    const legacyAcl = await aclProbe.query(`SELECT
      has_table_privilege('karixo_legacy_test','public.messages','SELECT') AS can_select,
      has_table_privilege('karixo_legacy_test','public.messages','INSERT') AS can_insert,
      has_schema_privilege('karixo_legacy_test','public','USAGE') AS schema_usage,
      (SELECT r.rolname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles r ON r.oid=c.relowner WHERE c.oid='public.messages'::regclass) AS messages_owner,
      (SELECT string_agg(policyname || ':' || array_to_string(roles,','), ',') FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='messages') AS policies`);
    assert.equal(legacyAcl.rows[0].can_select, true, JSON.stringify(legacyAcl.rows[0]));
    assert.equal(legacyAcl.rows[0].schema_usage, true, JSON.stringify(legacyAcl.rows[0]));
    await aclProbe.end();

    result = run(process.execPath, ["scripts/adopt-runflare-postgres.mjs"], {
      cwd: root,
      env: {
        PATH: process.env.PATH, NODE_ENV: "test", DATABASE_SSL: "false",
        KARIXO_ADOPTION_DBA_DATABASE_URL: dbaUrl,
        KARIXO_ADOPTION_LEGACY_ROLE: legacyRole,
        KARIXO_ADOPTION_CONFIRM_DATABASE: database,
      },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /"changedObjects":0/);

    admin = new pg.Client(adminUrl);
    await admin.connect();
    await admin.query("ALTER ROLE karixo_migrator LOGIN");
    await admin.end();
    admin = null;

    // The release migration connection now satisfies the same least-privilege
    // catalog predicate as the remote runner; all 53 migrations are idempotent.
    const migration = new pg.Client({ connectionString: `postgresql://karixo_migrator:migrator-fixture@127.0.0.1:${port}/${database}` });
    await migration.connect();
    const { rows: [roleProof] } = await migration.query(`
      SELECT r.rolname='karixo_migrator' AND r.rolcanlogin AND NOT r.rolsuper
        AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolbypassrls AND NOT r.rolinherit
        AND d.datdba=r.oid AND n.nspowner=r.oid
        AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS ok
      FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=current_database()
      JOIN pg_catalog.pg_namespace n ON n.nspname='public' WHERE r.rolname=current_user
    `);
    assert.equal(roleProof.ok, true);
    await migration.end();

    result = run(process.execPath, ["scripts/migrate.mjs"], {
      cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "test", DATABASE_URL: `postgresql://karixo_migrator:migrator-fixture@127.0.0.1:${port}/${database}` },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout.slice(-6000));
    assert.match(result.stdout, /schema up to date/);

    const runtimeUrl = `postgresql://karixo_runtime:runtime-fixture@127.0.0.1:${port}/${database}`;
    runtime = new pg.Client(runtimeUrl);
    await runtime.connect();
    // 0102: with no bound identity the adopted runtime sees no `users` rows.
    // That fail-closed behaviour is the contract, not an adoption failure, so
    // the old "runtime can still read users" probe is replaced by an assertion
    // that it cannot — and the row itself is verified through the app
    // credential, whose adoption bridge keeps it working in this window.
    assert.equal((await runtime.query("SELECT id FROM public.users WHERE id='adopt_customer'")).rowCount, 0,
      'adopted runtime is fail-closed on users without a bound identity');
    assert.equal((await runtime.query("SELECT has_table_privilege(current_user,'public.users','DELETE') AS allowed")).rows[0].allowed, false,
      'adopted runtime excludes direct users hard-delete');
    await assert.rejects(runtime.query("DELETE FROM public.users WHERE id='adopt_customer'"), e => e.code === "42501");
    const rowKeeper = new pg.Client(legacyUrl);
    await rowKeeper.connect();
    assert.equal((await rowKeeper.query("SELECT id FROM public.users WHERE id='adopt_customer'")).rowCount, 1,
      'denied user deletion preserves the row');
    await rowKeeper.end();
    await assert.rejects(runtime.query("CREATE TABLE public.adopt_probe(id int)"), e => e.code === "42501");
    await assert.rejects(runtime.query("CREATE ROLE adopt_probe"), e => e.code === "42501");
    await assert.rejects(runtime.query("SELECT * FROM public._karixo_migrations"), e => e.code === "42501");
    await assert.rejects(runtime.query("UPDATE public.ledger_entries SET amount_minor=amount_minor WHERE false"), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM public.financial_audit_logs WHERE false"), e => e.code === "42501");
    // 0102/0105: an unbound runtime connection may append only an anonymous
    // pre-session audit row. Attributing one to a resolved account requires the
    // signature-bound definer RPC, so the attributed variant must be refused.
    assert.equal((await runtime.query(`INSERT INTO public.user_activity_logs(user_id,action,entity_type)
      VALUES (NULL,'runtime-adopt','fixture')`)).rowCount, 1,
      'runtime continues an allowed anonymous application write');
    await assert.rejects(runtime.query(`INSERT INTO public.user_activity_logs(user_id,action,entity_type)
      VALUES ('adopt_customer','runtime-adopt-forged','fixture')`), e => e.code === "42501",
      'an unbound runtime cannot attribute an audit row to another account');
    await runtime.end();
    runtime = null;

    // The old app credential continues to perform its DML during the rollback
    // window; the final owner/runtime switch is an operator-controlled step.
    legacy = new pg.Client(legacyUrl);
    await legacy.connect();
    assert.equal((await legacy.query("SELECT count(*)::int FROM public.messages")).rows[0].count, 2);
    assert.equal((await legacy.query(`INSERT INTO public.user_activity_logs(user_id,action,entity_type)
      VALUES ('adopt_customer','legacy-adopt','fixture')`)).rowCount, 1,
      'legacy login keeps bridge DML on a relation that is not protected by signed notification operations');
    const after = (await legacy.query(`SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM conversations) AS conversations,
      (SELECT count(*)::int FROM messages) AS messages,
      (SELECT count(*)::int FROM notifications) AS notifications`)).rows[0];
    assert.deepEqual(after, before, 'the adoption rehearsal does not use a raw notification write that the signed database boundary intentionally forbids');
    await legacy.end();
    legacy = null;

    authenticated = new pg.Client(dbaUrl);
    await authenticated.connect();
    await authenticated.query("SET SESSION AUTHORIZATION authenticated");
    await authenticated.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: "adopt_customer", role: "authenticated" })]);
    assert.deepEqual((await authenticated.query("SELECT content FROM public.messages ORDER BY content")).rows.map(r => r.content), ["customer"]);
    assert.deepEqual((await authenticated.query("SELECT title FROM public.notifications ORDER BY title")).rows.map(r => r.title), ["customer"],
      'raw legacy writes cannot bypass the signed notification database boundary');
    await assert.rejects(authenticated.query("SELECT * FROM public.conversations"), e => e.code === "42501");
    await authenticated.end();
    authenticated = null;
  } finally {
    await authenticated?.end().catch(() => {});
    await runtime?.end().catch(() => {});
    await legacy?.end().catch(() => {});
    await blocker?.query("ROLLBACK").catch(() => {});
    await blocker?.end().catch(() => {});
    await admin?.end().catch(() => {});
    if (serverStarted) run(join(pgBin, "pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "-t", "30", "stop"]);
    rmSync(work, { recursive: true, force: true });
  }
});
