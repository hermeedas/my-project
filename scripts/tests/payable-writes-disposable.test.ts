import { activeMigrationCount } from "./active-migration-count.mjs";
import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import test from "node:test";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_payable_writes_suite";

test("runtime cannot write ledger history or payable caches outside evidence-bound operations", { skip: !socket, timeout: 20_000 }, async () => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined);
  assert.equal(process.env.NODE_ENV, "test");
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";
  const { pool } = await import("../../src/db");
  const { walletService } = await import("../../src/services/wallet/wallet-service");
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM public._karixo_migrations) AS tags`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, tags: activeMigrationCount });

    const { rows: [privileges] } = await pool.query(`SELECT
      has_table_privilege('karixo_runtime','public.ledger_entries','INSERT') AS ledger_insert,
      has_table_privilege('karixo_runtime','public.ledger_entries','UPDATE') AS ledger_update,
      has_table_privilege('karixo_runtime','public.ledger_entries','DELETE') AS ledger_delete,
      has_table_privilege('karixo_runtime','public.wallets','INSERT') AS wallet_insert,
      has_table_privilege('karixo_runtime','public.wallets','UPDATE') AS wallet_update,
      has_table_privilege('karixo_runtime','public.wallets','DELETE') AS wallet_delete,
      has_function_privilege('karixo_runtime','public.karixo_ledger_append_internal(uuid,text,text,text,uuid,uuid,text,text,integer,public.ledger_direction,text,text)','EXECUTE') AS append_internal,
      has_function_privilege('karixo_runtime','public.karixo_ledger_capture_payment(text,uuid)','EXECUTE') AS capture_operation`);
    assert.deepEqual(privileges, {
      ledger_insert: false, ledger_update: false, ledger_delete: false,
      wallet_insert: false, wallet_update: false, wallet_delete: false,
      append_internal: false, capture_operation: true,
    });
    const { rows: functions } = await pool.query(`SELECT p.proname, pg_get_userbyid(p.proowner) AS owner,
        p.prosecdef AS security_definer, p.proconfig AS config
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname IN (
        'karixo_ledger_append_internal','karixo_ledger_lock_internal','karixo_ledger_refresh_cache_internal',
        'karixo_ledger_capture_payment','karixo_ledger_release_escrow','karixo_ledger_complete_refund',
        'karixo_ledger_reserve_withdrawal','karixo_ledger_reverse_withdrawal')`);
    assert.equal(functions.length, 8);
    assert.ok(functions.every((fn: { owner: string; security_definer: boolean; config: string[] | null }) =>
      fn.owner !== "karixo_runtime" && fn.security_definer &&
      fn.config?.some((setting) => setting.startsWith("search_path=pg_catalog, public, pg_temp"))));

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE karixo_runtime");
      await client.query("SAVEPOINT direct_ledger_probe");
      await assert.rejects(client.query(`INSERT INTO public.ledger_entries
        (transaction_id,actor_id,entry_type,amount,amount_minor,currency,direction,account,status)
        VALUES (gen_random_uuid(),'synthetic-user','specialist_payable',1,1,'TOMAN','credit','specialist_payable_pending','posted')`),
        (error: { code?: string }) => error.code === "42501");
      await client.query("ROLLBACK TO SAVEPOINT direct_ledger_probe");
      await client.query("SAVEPOINT forged_debit_probe");
      await assert.rejects(client.query(`INSERT INTO public.ledger_entries
        (transaction_id,actor_id,entry_type,amount,amount_minor,currency,direction,account,status)
        VALUES (gen_random_uuid(),'synthetic-user','payout_requested',1,1,'TOMAN','debit','specialist_payable_settled','posted')`),
        (error: { code?: string }) => error.code === "42501");
      await client.query("ROLLBACK TO SAVEPOINT forged_debit_probe");
      await client.query("SAVEPOINT direct_cache_probe");
      await assert.rejects(client.query("UPDATE public.wallets SET available_balance=available_balance+1"),
        (error: { code?: string }) => error.code === "42501");
      await client.query("ROLLBACK TO SAVEPOINT direct_cache_probe");
      await client.query("SAVEPOINT append_function_probe");
      await assert.rejects(client.query(`SELECT public.karixo_ledger_append_internal(
        gen_random_uuid(),NULL,NULL,NULL,NULL,NULL,'synthetic-user','specialist_payable',1,
        'credit','specialist_payable_pending',NULL)`), (error: { code?: string }) => error.code === "42501");
      await client.query("ROLLBACK TO SAVEPOINT append_function_probe");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    const before = await pool.query("SELECT count(*)::int AS n FROM public.wallets WHERE user_id='synthetic-user'");
    const snapshot = await walletService.getBalance("synthetic-user");
    assert.deepEqual(snapshot, { userId: "synthetic-user", availableBalance: 0, lockedBalance: 0 });
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.wallets WHERE user_id='synthetic-user'")).rows[0].n,
      before.rows[0].n, "balance display never creates or mutates its cache row");
    assert.throws(() => walletService.setBalance("synthetic-user", 1), /MANUAL_BALANCE_EDIT_FORBIDDEN/);
    assert.equal("credit" in walletService, false);
    assert.equal("debit" in walletService, false);
    assert.equal(typeof walletService.reserveWithdrawal, "function");
    assert.equal(typeof walletService.reverseWithdrawal, "function");
  } finally {
    await pool.end();
  }
});
