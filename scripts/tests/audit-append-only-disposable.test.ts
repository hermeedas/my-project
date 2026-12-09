import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { test } from "node:test";
import { Client } from "pg";

// Intentionally separate from npm test. No supplied DB URL is accepted. The
// disposable cluster must use a private Unix socket and the dedicated DB/role.
// This suite proves migration 0101_audit_activity_runtime_append_only on a
// real PostgreSQL: the web runtime role stays append+read on the audit trail
// and activity logs, cannot rewrite or erase evidence (UPDATE/DELETE/TRUNCATE
// fail closed at the database boundary), and the owner-side retention lane
// still works.
const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;

const EVIDENCE_TABLES = [
  "public.audit_logs",
  "public.admin_activity_logs",
  "public.user_activity_logs",
] as const;

const FIXTURE_INSERTS: Record<(typeof EVIDENCE_TABLES)[number], string> = {
  "public.audit_logs":
    `INSERT INTO public.audit_logs (action, entity_type) VALUES ('fixture:append-only-boundary', 'fixture') RETURNING id::text`,
  "public.admin_activity_logs":
    `INSERT INTO public.admin_activity_logs (user_name, role_name, action, module) VALUES ('fixture', 'fixture', 'fixture:append-only-boundary', 'fixture') RETURNING id::text`,
  // 0102 scopes user_activity_logs writes to the bound subject, and 0105 made
  // user_id nullable so an unbound runtime connection can still append the
  // anonymous pre-session marker. This suite runs unbound on purpose — it is
  // about the 0101 privilege matrix, not about identity scoping — so it uses
  // the lane the policy actually permits. Deliberately no RETURNING: that
  // clause is evaluated under the table's SELECT policy, which an unbound
  // connection cannot satisfy for the anonymous row, so it would report a
  // successful append as a 42501. See the owner-lane confirmation below.
  "public.user_activity_logs":
    `INSERT INTO public.user_activity_logs (user_id, action, entity_type) VALUES (NULL, 'fixture:append-only-boundary', 'fixture')`,
};

test("append-only audit and activity logs are enforced at the runtime boundary on a disposable PostgreSQL", { skip: !socket }, async () => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined, "Do not inherit any DATABASE_URL");

  const owner = new Client({ host: socket, user: "karixo_test", database: "karixo_audit_append_only_suite", ssl: false });
  await owner.connect();
  const runtime = new Client({ host: socket, user: "karixo_runtime", database: "karixo_audit_append_only_suite", ssl: false });
  await runtime.connect();
  const inserted = new Map<string, string>();
  try {
    // The fixture database must have applied the full journal, including 0101.
    const { rows: [ledger] } = await owner.query(
      `SELECT count(*)::int AS applied FROM public._karixo_migrations WHERE tag='0101_audit_activity_runtime_append_only'`);
    assert.equal(ledger.applied, 1, "migration 0101 must be applied in the disposable fixture");

    // user_activity_logs.user_id references users; a dedicated fixture user
    // keeps the foreign key honest without touching shared suite databases.
    await owner.query(
      `INSERT INTO public.users (id, phone, role) VALUES ('fixture-audit-append-only', '09120000001', 'client')
       ON CONFLICT (id) DO NOTHING`);

    for (const table of EVIDENCE_TABLES) {
      // Privilege matrix as seen by the owner: the runtime keeps read+append
      // and loses every mutation path, including TRUNCATE.
      const { rows: [privileges] } = await owner.query(
        `SELECT has_table_privilege('karixo_runtime', $1, 'SELECT')   AS can_read,
                has_table_privilege('karixo_runtime', $1, 'INSERT')   AS can_append,
                has_table_privilege('karixo_runtime', $1, 'UPDATE')   AS can_update,
                has_table_privilege('karixo_runtime', $1, 'DELETE')   AS can_delete,
                has_table_privilege('karixo_runtime', $1, 'TRUNCATE') AS can_truncate`,
        [table]);
      assert.deepEqual(privileges, {
        can_read: true, can_append: true,
        can_update: false, can_delete: false, can_truncate: false,
      }, `${table} runtime privilege matrix`);

      // The append lane really works end to end for the runtime role.
      const anonymousActivity = table === "public.user_activity_logs";
      const appended = await runtime.query(FIXTURE_INSERTS[table]);
      // 0102 scopes user_activity_logs reads to the subject (or staff), so an
      // unbound runtime connection cannot see the anonymous row it just
      // appended. That fail-closed read is the contract; the owner lane, which
      // bypasses RLS, is what confirms the append actually landed.
      const insertedId = anonymousActivity
        ? (await owner.query(
            `SELECT id::text AS id FROM public.user_activity_logs
              WHERE action = 'fixture:append-only-boundary'
              ORDER BY created_at DESC, id DESC LIMIT 1`)).rows[0]?.id
        : appended.rows[0]?.id;
      assert.ok(insertedId, `${table} runtime insert lands`);
      inserted.set(table, insertedId);
      const reader = anonymousActivity ? owner : runtime;
      const { rows: [readBack] } = await reader.query(
        `SELECT count(*)::int AS seen FROM ${table} WHERE id = $1::uuid`, [insertedId]);
      assert.equal(readBack.seen, 1, `${table} runtime read-back`);
      if (anonymousActivity) {
        assert.equal((await runtime.query(
          `SELECT count(*)::int AS seen FROM public.user_activity_logs WHERE id = $1::uuid`, [insertedId]
        )).rows[0].seen, 0, "an unbound runtime cannot read back the row it appended (0102)");
        // The fixture user exists so the foreign key is satisfied and the
        // row-level policy — not the FK — is what refuses this insert.
        await assert.rejects(
          runtime.query(`INSERT INTO public.user_activity_logs (user_id, action, entity_type)
            VALUES ('fixture-audit-append-only', 'fixture:attributed', 'fixture')`),
          (error: unknown) => (error as { code?: string }).code === "42501",
          "an unbound runtime cannot attribute an activity row to another account (0102)");
      }

      // Every mutation path fails closed at the database boundary (42501),
      // not merely by application convention.
      await assert.rejects(
        runtime.query(`UPDATE ${table} SET action = 'tampered' WHERE id = $1::uuid`, [insertedId]),
        (error: unknown) => (error as { code?: string }).code === "42501",
        `${table} runtime UPDATE must be denied`);
      await assert.rejects(
        runtime.query(`DELETE FROM ${table} WHERE id = $1::uuid`, [insertedId]),
        (error: unknown) => (error as { code?: string }).code === "42501",
        `${table} runtime DELETE must be denied`);
      await assert.rejects(
        runtime.query(`TRUNCATE ${table}`),
        (error: unknown) => (error as { code?: string }).code === "42501",
        `${table} runtime TRUNCATE must be denied`);

      // The evidence row is untouched after the denied mutations.
      const { rows: [untouched] } = await owner.query(
        `SELECT action FROM ${table} WHERE id = $1::uuid`, [insertedId]);
      assert.match(untouched.action, /fixture:append-only-boundary/);
    }

    // The retention lane (owner/worker side) still deletes expired rows —
    // 0101 narrows only the web runtime role.
    for (const table of EVIDENCE_TABLES) {
      const id = inserted.get(table)!;
      const { rowCount } = await owner.query(`DELETE FROM ${table} WHERE id = $1::uuid`, [id]);
      assert.equal(rowCount, 1, `${table} owner retention delete`);
    }
  } finally {
    await owner.end();
    await runtime.end();
  }
});
