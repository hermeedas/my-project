import { activeMigrationCount } from "./active-migration-count.mjs";
// Invoked only from the fixture runner. Proves preservation, idempotence and
// failure semantics against real PostgreSQL, with independent CLI processes.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { statSync, realpathSync, readFileSync } from "node:fs";
import pg from "pg";
import { inspectReleaseState } from "../release-state.mjs";

const socket = process.env.KARIXO_RBAC_TEST_SOCKET;
assert.match(socket ?? "", /^\/tmp\/karixo-qa\.[A-Za-z0-9]+\/sock$/);
assert.equal(realpathSync(socket), socket);
assert.equal(statSync(socket).uid, process.getuid?.());
assert.equal(statSync(socket).mode & 0o077, 0);
assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
const db = new pg.Client({ host: socket, user: "karixo_qa", database: "postgres", port: 5432, ssl: false });
const run = (mode, status) => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/sync-rbac.mjs", mode, "--local-test"], { encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
};
async function snapshot() {
  const { rows: [row] } = await db.query(`SELECT
    ARRAY(SELECT id FROM roles ORDER BY id) AS roles,
    ARRAY(SELECT id FROM permissions ORDER BY id) AS permissions,
    ARRAY(SELECT id FROM role_permissions ORDER BY id) AS links,
    ARRAY(SELECT id FROM user_roles ORDER BY id) AS grants`);
  return row;
}
async function release(options) {
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try { return await inspectReleaseState(db, options); }
  finally { await db.query("ROLLBACK"); }
}
await db.connect();
try {
  const { rows: [identity] } = await db.query("SELECT current_user AS role, inet_server_addr() IS NULL AS local, current_setting('listen_addresses') AS listen");
  assert.deepEqual(identity, { role: "karixo_qa", local: true, listen: "" });
  const { rows: [fixture] } = await db.query("INSERT INTO roles(key,name) VALUES('fixture_custom','fixture') RETURNING id");
  const first = await snapshot();
  assert.ok(first.links.length, "include seeded legacy route permissions in the preservation check");
  assert.equal(run("--check", 3).status, "drift");
  assert.ok((await release()).issues.includes("RBAC_NOT_CURRENT"));
  assert.deepEqual(await snapshot(), first, "check never writes");
  const applied = run("--apply", 0);
  assert.ok(applied.linksAdded > 0);
  assert.ok(applied.preservedOtherLinks > 0);
  const after = await snapshot();
  for (const bucket of ["roles", "permissions", "links"]) assert.ok(first[bucket].every((id) => after[bucket].includes(id)));
  assert.deepEqual(after.grants, first.grants);
  assert.equal(run("--check", 0).status, "current");
  assert.equal(run("--apply", 0).linksAdded, 0);
  assert.deepEqual(await release({ quota: true }), { issues: [], legacyEntriesUnverified: activeMigrationCount });
  await assert.rejects(inspectReleaseState(db), /READ_ONLY_TRANSACTION/);
  assert.deepEqual((await release({ realtime: true })).issues, ["REALTIME_PUBLICATION_NOT_READY"]);
  await db.query("CREATE PUBLICATION supabase_realtime FOR TABLE public.messages, public.notifications");
  try { assert.deepEqual((await release({ realtime: true, quota: true })).issues, []); }
  finally { await db.query("DROP PUBLICATION supabase_realtime"); }
  const migration = readFileSync("drizzle/0061_schema_health_indexes.sql", "utf8").split("--> statement-breakpoint");
  await db.query("ALTER INDEX public.idx_bookings_user_id RENAME TO fixture_bookings_idx");
  try {
    assert.ok((await release()).issues.includes("RELEASE_INDEXES_NOT_READY"));
    await db.query("CREATE INDEX idx_bookings_user_id ON public.bookings(request_id)");
    try {
      await assert.rejects(db.query(migration[0]), /invalid or conflicting definition/);
      assert.ok((await release()).issues.includes("RELEASE_INDEXES_NOT_READY"));
    } finally { await db.query("DROP INDEX public.idx_bookings_user_id"); }
  } finally { await db.query("ALTER INDEX public.fixture_bookings_idx RENAME TO idx_bookings_user_id"); }
  // Replaying the complete migration against correct, already-existing indexes
  // is a no-op and its postcondition verifies the catalog again.
  for (const statement of migration) if (statement.trim()) await db.query(statement);
  assert.deepEqual((await release()).issues, []);
  console.log("Release gate rehearsal: strict catalog, conflicting index refusal, fixture publication and lost index verified");
  assert.deepEqual(await snapshot(), after, "replay changes no row IDs or assignments");
  await db.query("UPDATE roles SET is_active=false WHERE key='guest'");
  const blocked = run("--apply", 3);
  assert.deepEqual(blocked.conflicts, ["guest"]);
  assert.equal((await db.query("SELECT is_active FROM roles WHERE key='guest'")).rows[0].is_active, false);
  assert.deepEqual(await snapshot(), after);
  await db.query("UPDATE roles SET is_active=true WHERE key='guest'");
  await db.query("DELETE FROM roles WHERE id=$1", [fixture.id]);
  console.log("RBAC rehearsal: read-only check, insertion-only replay and conflict refusal verified");
} finally { await db.end(); }
