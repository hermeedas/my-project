// Opt-in live PostgreSQL role/RLS verification. This test writes temporary
// rows, so it refuses every database that is not an explicitly named local
// *_security_test fixture. Apply the full migration journal before running.
//
//   KARIXO_RLS_TEST_ADMIN_DATABASE_URL=postgresql://...@127.0.0.1:5433/karixo_security_test
//   KARIXO_RLS_TEST_RUNTIME_DATABASE_URL=postgresql://karixo_runtime:...@127.0.0.1:5433/karixo_security_test
//   node --test scripts/tests/realtime-rbac.integration.test.mjs

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import pg from "pg";

const adminUrl = process.env.KARIXO_RLS_TEST_ADMIN_DATABASE_URL;
const runtimeUrl = process.env.KARIXO_RLS_TEST_RUNTIME_DATABASE_URL;
const enabled = Boolean(adminUrl && runtimeUrl);

test("PostgreSQL authenticated RLS and karixo_runtime least privilege", { skip: !enabled }, async () => {
  const admin = new URL(adminUrl);
  const runtime = new URL(runtimeUrl);
  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
  assert.ok(localHosts.has(admin.hostname), "admin fixture URL must be loopback-only");
  assert.ok(localHosts.has(runtime.hostname), "runtime fixture URL must be loopback-only");
  assert.match(decodeURIComponent(admin.pathname.slice(1)), /_security_test$/,
    "refusing to write outside an explicitly disposable *_security_test database");
  assert.equal(admin.hostname, runtime.hostname);
  assert.equal(admin.port || "5432", runtime.port || "5432");
  assert.equal(admin.pathname, runtime.pathname);
  assert.equal(decodeURIComponent(runtime.username), "karixo_runtime");

  const adminClient = new pg.Client(adminUrl);
  const runtimeClient = new pg.Client(runtimeUrl);
  const fixture = randomUUID().replaceAll("-", "");
  const customer = `rls_customer_${fixture}`;
  const outsider = `rls_outsider_${fixture}`;
  const specialist = `rls_specialist_${fixture}`;
  const specialistProfile = `rls_profile_${fixture}`;
  const customerConversation = `rls_customer_conv_${fixture}`;
  const outsiderConversation = `rls_outsider_conv_${fixture}`;

  await adminClient.connect();
  try {
    const migrationRole = await adminClient.query(`
      SELECT r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole,
             r.rolbypassrls, r.rolinherit,
             d.datdba = r.oid AS owns_database,
             n.nspowner = r.oid AS owns_public_schema,
             EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS has_memberships
      FROM pg_catalog.pg_roles r
      JOIN pg_catalog.pg_database d ON d.datname = current_database()
      JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
      WHERE r.rolname = 'karixo_migrator'
    `);
    assert.equal(migrationRole.rowCount, 1, "the isolated migration role must exist");
    assert.deepEqual(migrationRole.rows[0], {
      rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false,
      rolbypassrls: false, rolinherit: false, owns_database: true,
      owns_public_schema: true, has_memberships: false,
    });

    const roles = await adminClient.query(`
      SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls
      FROM pg_catalog.pg_roles r
      WHERE r.rolname IN ('authenticated', 'karixo_runtime')
    `);
    assert.equal(roles.rows.length, 2, "both restricted roles must exist");
    const authRole = roles.rows.find((role) => role.rolname === "authenticated");
    const runtimeRole = roles.rows.find((role) => role.rolname === "karixo_runtime");
    assert.equal(authRole.rolcanlogin, false);
    assert.equal(authRole.rolsuper || authRole.rolbypassrls, false);
    assert.equal(runtimeRole.rolcanlogin, true);
    assert.equal(runtimeRole.rolsuper || runtimeRole.rolcreatedb || runtimeRole.rolcreaterole || runtimeRole.rolbypassrls, false);

    await adminClient.query("BEGIN");
    await adminClient.query(
      `INSERT INTO public.users(id, phone, role) VALUES
       ($1, $2, 'client'), ($3, $4, 'client'), ($5, $6, 'specialist')`,
      [customer, `+370${fixture.slice(0, 8)}`, outsider, `+371${fixture.slice(0, 8)}`, specialist, `+372${fixture.slice(0, 8)}`],
    );
    await adminClient.query(
      "INSERT INTO public.specialist_profiles(id, user_id) VALUES ($1, $2)",
      [specialistProfile, specialist],
    );
    await adminClient.query(
      `INSERT INTO public.conversations(id, customer_id, specialist_id) VALUES
       ($1, $2, $4), ($3, $5, $4)`,
      [customerConversation, customer, outsiderConversation, specialistProfile, outsider],
    );
    await adminClient.query(
      `INSERT INTO public.messages(conversation_id, sender_id, content) VALUES
       ($1, $2, 'customer-only'), ($3, $4, 'outsider-only'), ($1, $5, 'specialist-visible')`,
      [customerConversation, customer, outsiderConversation, outsider, specialist],
    );
    await adminClient.query(
      "INSERT INTO public.notifications(user_id, title) VALUES ($1, 'customer-only'), ($2, 'outsider-only')",
      [customer, outsider],
    );
    await adminClient.query("COMMIT");

    const asAuthenticated = async (subject) => {
      const client = new pg.Client(adminUrl);
      await client.connect();
      try {
        // The fixture administrator switches to the same NOLOGIN role used by
        // Realtime, so the SQL privilege/RLS checks run as authenticated.
        await client.query("SET SESSION AUTHORIZATION authenticated");
        await client.query("SELECT set_config('request.jwt.claims', $1, false)", [
          JSON.stringify({ sub: subject, role: "authenticated" }),
        ]);
        return client;
      } catch (error) {
        await client.end().catch(() => {});
        throw error;
      }
    };

    const customerSession = await asAuthenticated(customer);
    try {
      const rows = await customerSession.query(
        "SELECT content FROM public.messages ORDER BY content",
      );
      assert.deepEqual(rows.rows.map((row) => row.content), ["customer-only", "specialist-visible"]);
      const notifications = await customerSession.query("SELECT title FROM public.notifications");
      assert.deepEqual(notifications.rows.map((row) => row.title), ["customer-only"]);
      await assert.rejects(
        customerSession.query("SELECT * FROM public.conversations"),
        (error) => error.code === "42501",
        "authenticated must not read conversation rows directly",
      );
      await assert.rejects(
        customerSession.query("SELECT * FROM public.specialist_profiles"),
        (error) => error.code === "42501",
        "authenticated must not read specialist profile rows directly",
      );
    } finally {
      await customerSession.end();
    }

    const outsiderSession = await asAuthenticated(outsider);
    try {
      const rows = await outsiderSession.query("SELECT content FROM public.messages");
      assert.deepEqual(rows.rows.map((row) => row.content), ["outsider-only"]);
      const notifications = await outsiderSession.query("SELECT title FROM public.notifications");
      assert.deepEqual(notifications.rows.map((row) => row.title), ["outsider-only"]);
    } finally {
      await outsiderSession.end();
    }

    await runtimeClient.connect();
    assert.equal((await runtimeClient.query("SELECT current_user")).rows[0].current_user, "karixo_runtime");
    // 0102 bound every users read/write to a verified transaction identity.
    // This connection has none, so the account table is invisible: the
    // enumeration read and the silent no-op update the audit reported are
    // both closed. The positive (identity-bound) path is asserted in
    // rls-identity-disposable.test.mjs, which holds the signing secret.
    assert.equal((await runtimeClient.query("SELECT id FROM public.users WHERE id = $1", [customer])).rowCount, 0,
      "unscoped runtime cannot read an account row (0102 identity-bound users policy)");
    assert.equal((await runtimeClient.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n, 0,
      "unscoped runtime cannot enumerate the account table");
    assert.equal((await runtimeClient.query("UPDATE public.users SET first_name = 'runtime-probe' WHERE id = $1", [customer])).rowCount, 0,
      "unscoped runtime update matches no row instead of silently succeeding");
    assert.equal((await runtimeClient.query("SELECT has_table_privilege(current_user,'public.users','SELECT') AS can_select, has_table_privilege(current_user,'public.users','DELETE') AS can_delete")).rows[0].can_delete, false,
      "table-level hard-delete stays revoked; SELECT remains for bound identities");
    assert.equal((await runtimeClient.query("SELECT has_table_privilege(current_user,'public.notifications','INSERT') AS can_insert")).rows[0].can_insert, false,
      "runtime cannot insert notification rows directly");
    assert.equal((await runtimeClient.query("SELECT has_table_privilege(current_user,'public.notifications','DELETE') AS can_delete")).rows[0].can_delete, false,
      "runtime cannot delete notification rows directly");
    assert.equal((await runtimeClient.query("SELECT has_function_privilege(current_user,'public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text)','EXECUTE') AS can_create")).rows[0].can_create, true,
      "runtime creates notifications only through the signed operation");
    await assert.rejects(runtimeClient.query("INSERT INTO public.notifications(user_id, title) VALUES ($1, $2)", [customer, `runtime-${fixture}`]),
      error => error.code === "42501" || error.code === "42501", "arbitrary notification insert is denied");
    await assert.rejects(runtimeClient.query("CREATE TABLE public.runtime_ddl_probe(id integer)"),
      (error) => error.code === "42501", "runtime cannot run DDL");
    await assert.rejects(runtimeClient.query("CREATE ROLE runtime_role_probe"),
      (error) => error.code === "42501", "runtime cannot create roles");
    await assert.rejects(runtimeClient.query("UPDATE public.ledger_entries SET amount_minor = amount_minor WHERE false"),
      (error) => error.code === "42501", "runtime cannot alter append-only financial ledger entries");
    await assert.rejects(runtimeClient.query("DELETE FROM public.ledger_entries WHERE false"),
      (error) => error.code === "42501", "runtime cannot delete append-only financial ledger entries");
    await assert.rejects(runtimeClient.query("DELETE FROM public.financial_audit_logs WHERE false"),
      (error) => error.code === "42501", "runtime cannot delete financial audit records");
    await assert.rejects(runtimeClient.query("SELECT * FROM public._karixo_migrations"),
      (error) => error.code === "42501", "runtime cannot inspect the migration ledger");
  } finally {
    await runtimeClient.end().catch(() => {});
    await adminClient.query("ROLLBACK").catch(() => {});
    await adminClient.query("DELETE FROM public.notifications WHERE user_id IN ($1, $2, $3)", [customer, outsider, specialist]).catch(() => {});
    await adminClient.query("DELETE FROM public.messages WHERE conversation_id IN ($1, $2)", [customerConversation, outsiderConversation]).catch(() => {});
    await adminClient.query("DELETE FROM public.conversations WHERE id IN ($1, $2)", [customerConversation, outsiderConversation]).catch(() => {});
    await adminClient.query("DELETE FROM public.specialist_profiles WHERE id = $1", [specialistProfile]).catch(() => {});
    await adminClient.query("DELETE FROM public.users WHERE id IN ($1, $2, $3)", [customer, outsider, specialist]).catch(() => {});
    await adminClient.end();
  }
});
