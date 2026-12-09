import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
const socket = process.env.KARIXO_RBAC_TEST_SOCKET;
assert.match(socket ?? '', /^\/tmp\/karixo-qa\.[A-Za-z0-9]+\/sock$/);
const db = new pg.Client({ host: socket, database: 'postgres', user: 'karixo_qa' });
await db.connect();
try {
  assert.equal((await db.query("SELECT current_user='karixo_qa' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')='' AS isolated")).rows[0].isolated, true);
  await db.query('CREATE ROLE karixo_backend_api NOLOGIN NOBYPASSRLS; CREATE ROLE managed_web_fixture NOLOGIN NOBYPASSRLS; GRANT karixo_backend_api TO managed_web_fixture');
  await db.query(readFileSync(new URL('../../deploy/runflare/server-rls.sql',import.meta.url),'utf8'));
  await db.query('BEGIN');
  await db.query('SET LOCAL ROLE managed_web_fixture');
  const { rows: [row] } = await db.query(`SELECT has_table_privilege('public.messages','SELECT') AS reading,
      NOT has_table_privilege('public.messages','DELETE') AS no_delete,
      NOT pg_has_role('authenticated','karixo_backend_api','MEMBER') AS browser_isolated,
      NOT (SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS no_bypass`);
  assert.deepEqual(row, { reading:true, no_delete:true, browser_isolated:true, no_bypass:true });
  await db.query('SELECT id FROM public.messages LIMIT 0; SELECT id FROM public.notifications LIMIT 0');
  await assert.rejects(db.query('ALTER TABLE public.messages DISABLE ROW LEVEL SECURITY'), (e) => e.code === '42501');
  await db.query('ROLLBACK');
  console.log('Managed server role: narrow privileges, separate browser role, no DDL/no message DELETE.');
} finally { await db.end(); }
