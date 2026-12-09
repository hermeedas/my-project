import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { test } from "node:test";
import { Client } from "pg";

// Intentionally separate from npm test. No supplied DB URL is accepted. The
// disposable cluster must use a private Unix socket and the dedicated DB/role.
const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
test("managed markers and scheduled mutation safety on a disposable PostgreSQL", { skip: !socket }, async () => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined, "Do not inherit any DATABASE_URL");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/karixo_disposable?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";

  const { db, pool } = await import("../../src/db/index");
  const { autoReleaseExpiredConfirmations } = await import("../../src/core/booking/autoRelease");
  const { expireStaleRequests } = await import("../../src/services/maintenance/request-expiry-service");
  const { runManagedMaintenance, runScheduledJobs } = await import("../../src/services/maintenance/scheduler-run");
  const { beginManagedMigration, ensureManagedMigrationState, finishManagedMigration, inspectMigrationState, migrationChecksum } =
    await import("../managed-migration-state.mjs");

  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: "karixo_disposable", role: "karixo_test", unix: true, users: 0, tags: activeMigrationCount });

    const targetId = "00000000-0000-4000-8000-000000000001";
    const target = { database: db, targetId, databaseName: "karixo_disposable", role: "karixo_test" };
    const { managedTargetQuery } = await import("../managed-target.mjs");
    const { enrollManagedTarget } = await import("../enroll-managed-target.mjs");
    const markerQuery = managedTargetQuery(targetId, target.databaseName, target.role);
    assert.deepEqual(await runManagedMaintenance("hourly", target), { status: "target_unverified" });

    // Simulate the production owner contract rather than inserting the row as
    // the disposable superuser: the marker schema/table owner is migrator, who
    // has no role-management, database-creation, RLS-bypass or replication power.
    await pool.query(`CREATE ROLE karixo_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT NOREPLICATION`);
    await pool.query(`GRANT CREATE ON DATABASE karixo_disposable TO karixo_migrator`);
    await pool.query(`ALTER SCHEMA karixo_ops OWNER TO karixo_migrator;
      ALTER TABLE karixo_ops.managed_target OWNER TO karixo_migrator`);
    const migrator = new Client({ host: socket, user: "karixo_migrator", database: "karixo_disposable", ssl: false });
    await migrator.connect();
    try {
      const enrollmentMigration = readFileSync("drizzle/0108_managed_target_enrollment.sql", "utf8");
      for (const statement of enrollmentMigration.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) {
        await migrator.query(statement);
      }
      assert.deepEqual(await enrollManagedTarget(migrator, targetId), { enrolled: true });
      assert.deepEqual(await enrollManagedTarget(migrator, targetId), { enrolled: false }, "same target is idempotent");
      await assert.rejects(enrollManagedTarget(migrator, "00000000-0000-4000-8000-000000000002"), /TARGET_MARKER_ALREADY_ENROLLED/);
    } finally { await migrator.end(); }
    assert.equal((await pool.query(markerQuery)).rows[0].matched, true);
    assert.deepEqual(await runManagedMaintenance("hourly", { ...target, targetId: "00000000-0000-4000-8000-000000000002" }), { status: "target_unverified" });
    assert.deepEqual(await runManagedMaintenance("hourly", { ...target, role: "another_role" }), { status: "target_unverified" });
    assert.deepEqual(await runManagedMaintenance("hourly", { ...target, databaseName: "another_database" }), { status: "target_unverified" });
    await pool.query(`UPDATE karixo_ops.managed_target SET database_oid=(SELECT oid FROM pg_database WHERE datname='postgres')`);
    assert.equal((await pool.query(markerQuery)).rows[0].matched, false, "copied marker with other database OID is rejected");
    assert.deepEqual(await runManagedMaintenance("hourly", target), { status: "target_unverified" });
    await pool.query(`UPDATE karixo_ops.managed_target SET database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())`);
    const runManaged = (kind: "hourly" | "daily" | "heavy") => runManagedMaintenance(kind, target);

    const tag = "local_marker_fixture";
    const digest = migrationChecksum("SELECT 1;");
    const writer = new Client({ host: socket, user: "karixo_test", database: "karixo_disposable", ssl: false });
    await writer.connect();
    try {
      await ensureManagedMigrationState(writer);
      await beginManagedMigration(writer, tag, digest);
    } finally {
      await writer.end();
    }
    const readMarkers = async () => (await pool.query(`SELECT * FROM public._karixo_managed_migration_state`)).rows;
    const source = new Map([[tag, { sha256: digest }]]);
    assert.equal(inspectMigrationState(await readMarkers(), new Set(), source), "unfinished", "dirty marker survived disconnect");
    const finisher = await pool.connect();
    try {
      await assert.rejects(finishManagedMigration(finisher, tag, migrationChecksum("SELECT 2;")));
      assert.equal((await finisher.query(`SELECT 1 FROM public._karixo_migrations WHERE tag=$1`, [tag])).rowCount, 0,
        "failed completion left no legacy tag");
      await finishManagedMigration(finisher, tag, digest);
      assert.equal((await finisher.query(`SELECT 1 FROM public._karixo_migrations WHERE tag=$1`, [tag])).rowCount, 1);
      assert.equal(inspectMigrationState(await readMarkers(), new Set([tag]), source), "valid");
      await finisher.query(`DELETE FROM public._karixo_managed_migration_state WHERE tag=$1`, [tag]);
      await finisher.query(`DELETE FROM public._karixo_migrations WHERE tag=$1`, [tag]);
    } finally {
      finisher.release();
    }

    await pool.query(`
      INSERT INTO users(id, phone, role) VALUES ('fixture-client','09170000001','client'),('fixture-specialist','09350000001','specialist');
      INSERT INTO client_profiles(id,user_id) VALUES ('fixture-client-profile','fixture-client');
      INSERT INTO specialist_profiles(id,user_id) VALUES ('fixture-specialist-profile','fixture-specialist');
      INSERT INTO categories(id,name,slug) VALUES ('fixture-category','Fixture','fixture-category');
      INSERT INTO services(id,category_id,name,slug) VALUES ('fixture-service','fixture-category','Fixture','fixture-service');
      INSERT INTO requests(id,user_id,client_id,category_id,title,description,status,created_at)
        SELECT id,'fixture-client','fixture-client-profile','fixture-category','Fixture','Fixture',status::request_status,created_at
        FROM (VALUES ('expired','waiting_for_offers', now()-interval '40 days'),
          ('offer','waiting_for_offers', now()-interval '40 days'), ('payment','created', now()-interval '40 days'),
          ('dispute','offers_received', now()-interval '40 days'), ('locked','created', now()-interval '40 days'),
          ('recent','created',now())) AS fixture(id,status,created_at);
      INSERT INTO offers(id,request_id,specialist_id,user_id,price,estimated_days,status)
        VALUES ('fixture-offer','offer','fixture-specialist-profile','fixture-specialist',100,1,'pending');
      INSERT INTO payments(id,request_id,user_id,amount) VALUES ('fixture-payment','payment','fixture-client',100);
      INSERT INTO disputes(request_id,filed_by_id,filed_by_role,reason) VALUES ('dispute','fixture-client','client','Fixture');
    `);
    const { inspectManagedWorkflow, reconcileManagedWorkflow } = await import("../managed-workflow-sync.mjs");
    await pool.query(`
      INSERT INTO services(id,category_id,name,slug) VALUES
        ('fixture-new-service','fixture-category','Fixture','fixture-new-service'),
        ('fixture-inactive-service','fixture-category','Fixture','fixture-inactive-service'),
        ('fixture-unknown-service','fixture-category','Fixture','fixture-unknown-service');
      INSERT INTO specialist_services(specialist_id,service_id,is_active) VALUES
        ('fixture-specialist-profile','fixture-new-service',true),
        ('fixture-specialist-profile','fixture-inactive-service',false),
        ('fixture-specialist-profile','fixture-unknown-service',true);
      INSERT INTO service_booking_configs(specialist_id,service_id,booking_type,booking_mode,is_deposit_required,deposit_percentage,updated_at)
        VALUES ('fixture-specialist-profile','fixture-service','direct','consultation_only',false,0,'2026-01-01Z');
    `);
    const profiles = ["fixture-service", "fixture-new-service", "fixture-inactive-service"].map((slug) => ({
      slug, serviceCategory: "consultation", bookingMode: "approval_required", bookingType: "approval_required",
      allowedBookingModes: ["approval_required", "consultation_only"], supportsDeposit: true,
    }));
    const workflow = await pool.connect();
    try {
      await workflow.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      assert.deepEqual(await inspectManagedWorkflow(workflow, profiles), { needsUpdate: 1, needsInsert: 1, unclassifiedClaims: 1 });
      await workflow.query("ROLLBACK");
      await workflow.query("ALTER TABLE service_booking_configs ADD CONSTRAINT local_workflow_insert_fail CHECK (deposit_percentage <> 30)");
      try {
        await assert.rejects(reconcileManagedWorkflow(workflow, profiles));
        assert.deepEqual(await inspectManagedWorkflow(workflow, profiles), { needsUpdate: 1, needsInsert: 1, unclassifiedClaims: 1 });
      } finally {
        await workflow.query("ALTER TABLE service_booking_configs DROP CONSTRAINT local_workflow_insert_fail");
      }
      assert.deepEqual(await reconcileManagedWorkflow(workflow, profiles), { updated: 1, inserted: 1, unclassifiedClaims: 1 });
      const configs = () => workflow.query(`SELECT service_id,booking_mode,booking_type,is_deposit_required,deposit_percentage,updated_at
        FROM service_booking_configs ORDER BY service_id`);
      const first = (await configs()).rows;
      assert.equal(first.length, 2);
      assert.equal(first[0].service_id, "fixture-new-service");
      assert.equal(first[0].deposit_percentage, 30);
      assert.equal(first[1].booking_mode, "consultation_only");
      assert.equal(first[1].booking_type, "approval_required");
      assert.equal(first[1].is_deposit_required, false);
      assert.equal(first[1].deposit_percentage, 0);
      assert.deepEqual(await reconcileManagedWorkflow(workflow, profiles), { updated: 0, inserted: 0, unclassifiedClaims: 1 });
      assert.deepEqual((await configs()).rows, first, "no-op preserves timestamps and specialist choices");
    } finally {
      workflow.release();
    }

    assert.deepEqual(await runManaged("daily"), { status: "schema_missing", missing: ["public.agent_audit_logs"] });
    assert.equal((await pool.query(`SELECT status FROM requests WHERE id='expired'`)).rows[0].status, "waiting_for_offers");
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtext('karixo_managed_maintenance'))");
      assert.deepEqual(await runManaged("hourly"), { status: "busy" });
      await blocker.query("ROLLBACK");
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtext('karixo_managed_migrate'))");
      assert.deepEqual(await runManaged("hourly"), { status: "busy" });
      await blocker.query("ROLLBACK");
      const hourly = await runManaged("hourly");
      assert.equal(hourly.status, "ran");
      assert.equal(hourly.summary.failed, 0);
      assert.equal((await blocker.query(`SELECT 1 FROM scheduled_runs WHERE trigger='managed_hourly'`)).rowCount, 3);

      await blocker.query("BEGIN");
      await blocker.query(`UPDATE requests SET status='waiting_for_offers' WHERE id='locked'`);
      const results = await Promise.all([expireStaleRequests(), expireStaleRequests()]);
      assert.deepEqual(results.flatMap((r) => r.details.map((d) => d.requestId)), ["expired"]);
      await blocker.query(`UPDATE requests SET status='specialist_selected' WHERE id='locked'`);
      await blocker.query("COMMIT");
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    assert.equal((await expireStaleRequests()).expiredCount, 0);
    const { rows: statusRows } = await pool.query(`SELECT id,status FROM requests ORDER BY id`);
    assert.deepEqual(Object.fromEntries(statusRows.map(({ id, status }) => [id, status])), {
      dispute: "offers_received", expired: "cancelled", locked: "specialist_selected", offer: "waiting_for_offers",
      payment: "created", recent: "created",
    });

    await pool.query(`
      INSERT INTO bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,price,status,auto_release_at)
        VALUES ('fixture-booking','fixture-specialist-profile','fixture-client-profile','fixture-client','fixture-service',
        '2026-01-01','09:00','10:00',100,'waiting_confirmation',now()-interval '1 hour');
      ALTER TABLE booking_events ADD CONSTRAINT local_test_fail_event CHECK (action <> 'auto_release');
    `);
    try {
      await assert.rejects(autoReleaseExpiredConfirmations());
      const { rows: [booking] } = await pool.query(`SELECT status,customer_confirmed_at FROM bookings WHERE id='fixture-booking'`);
      assert.deepEqual(booking, { status: "waiting_confirmation", customer_confirmed_at: null });
    } finally {
      await pool.query(`ALTER TABLE booking_events DROP CONSTRAINT local_test_fail_event`);
    }
    const released = await Promise.all([autoReleaseExpiredConfirmations(), autoReleaseExpiredConfirmations()]);
    assert.equal(released.reduce((n, r) => n + r.processed, 0), 1);
    assert.equal((await pool.query(`SELECT 1 FROM booking_events WHERE booking_id='fixture-booking' AND action='auto_release'`)).rowCount, 1);

    // The legacy journal does not include the pending agent-audit table. Report
    // this as partial retention failure without losing successful delete counts.
    assert.equal((await pool.query(`SELECT to_regclass('public.agent_audit_logs') AS present`)).rows[0].present, null);
    await pool.query(`INSERT INTO sessions(id,user_id,token_hash,expires_at)
      VALUES ('fixture-session','fixture-client','fixture-session',now()-interval '30 days')`);
    const retention = await runScheduledJobs(["retention_cleanup"]);
    assert.equal(retention.failed, 1);
    assert.equal(retention.jobs[0].ok, false);
    assert.equal(retention.jobs[0].processed, 1);
    assert.equal((await pool.query(`SELECT success FROM scheduled_runs WHERE job_name='retention_cleanup'`)).rows[0].success, false);

    // Minimal local fixture only: reach a late subtask failure after session deletion.
    // Do not apply the pending migration to test this failure mode.
    await pool.query(`
      CREATE TABLE public.agent_audit_logs (id text PRIMARY KEY, created_at timestamptz NOT NULL);
      INSERT INTO public.agent_audit_logs VALUES ('local-agent-fixture', now()-interval '120 days');
      INSERT INTO sessions(id,user_id,token_hash,expires_at)
        VALUES ('fixture-session','fixture-client','fixture-session',now()-interval '30 days');
      CREATE FUNCTION public.local_retention_failure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'fixture refuses deletion'; END $$;
      CREATE TRIGGER local_retention_failure BEFORE DELETE ON public.agent_audit_logs
        FOR EACH ROW EXECUTE FUNCTION public.local_retention_failure();
    `);
    const managedFailure = await runManaged("heavy");
    assert.equal(managedFailure.status, "ran");
    assert.equal(managedFailure.summary.failed, 1);
    assert.equal(managedFailure.summary.jobs[0].processed, 0);
    assert.equal((await pool.query(`SELECT 1 FROM sessions WHERE id='fixture-session'`)).rowCount, 1);
    assert.equal((await pool.query(`SELECT success FROM scheduled_runs WHERE trigger='managed_heavy'`)).rows[0].success, false);
    await pool.query("DROP TRIGGER local_retention_failure ON public.agent_audit_logs");
    const managedSuccess = await runManaged("heavy");
    assert.equal(managedSuccess.status, "ran");
    assert.equal(managedSuccess.summary.failed, 0);
    assert.equal(managedSuccess.summary.jobs[0].processed, 2);

    // Rehearse the platform-only pending SQL by explicit selection on this
    // disposable database. It is not promoted into either migration journal.
    await pool.query(`DROP TABLE public.agent_audit_logs`);
    const pending = readFileSync(new URL("../../drizzle/pending/0043_platform_schema_health.sql", import.meta.url), "utf8")
      .split("--> statement-breakpoint");
    for (const statement of pending) await pool.query(statement);
    await pool.query(`INSERT INTO public.agent_audit_logs(id,action_type,input_summary,output_summary)
      VALUES ('local-audit','synthetic','fixture','fixture')`);
    for (const statement of pending) await pool.query(statement);
    assert.equal((await pool.query(`SELECT id FROM public.agent_audit_logs WHERE id='local-audit'`)).rowCount, 1);
    const { rows: [platformIndexes] } = await pool.query(`SELECT count(*)::int AS ready FROM pg_index i
      JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND i.indisvalid AND c.relname = ANY($1::text[])`, [[
        "idx_settlements_approved_by", "idx_agent_audit_action_type", "idx_agent_audit_status", "idx_agent_audit_created_at",
      ]]);
    assert.equal(platformIndexes.ready, 4);
    assert.equal((await pool.query(`SELECT count(*)::int AS total FROM public._karixo_migrations`)).rows[0].total, activeMigrationCount);
    const localDaily = await runManaged("daily");
    assert.equal(localDaily.status, "ran");
    assert.equal(localDaily.summary.failed, 0);
  } finally {
    await pool.end();
  }
});
