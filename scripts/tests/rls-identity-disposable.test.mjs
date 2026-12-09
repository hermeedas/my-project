import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const adminUrl = process.env.KARIXO_RLS_TEST_ADMIN_DATABASE_URL;
const runtimeUrl = process.env.KARIXO_RLS_TEST_RUNTIME_DATABASE_URL;
const secret = crypto.randomBytes(32);
process.env.DATABASE_RLS_CONTEXT_SECRET = secret.toString('hex');
process.env.DATABASE_RLS_CONTEXT_ENABLED = 'true';
const [{ drizzle }, { sql }, { withRlsUserTransaction, signRlsUserIdentity, signRlsDatabaseAction, runWithRlsUserIdentity, enterRlsUserIdentity, installRlsPoolHooks }] = await Promise.all([
  import('drizzle-orm/node-postgres'), import('drizzle-orm'), import('../../src/db/rls-identity.ts'),
]);
const signature = (subject, issued, nonce, xid) => crypto.createHmac('sha256', secret)
  .update(`${subject}|${issued}|${nonce}|${xid}`, 'utf8').digest('hex');
async function signedAuthQuery(client, payloadFor, queryFor) {
  await client.query('BEGIN');
  try {
    const xid = (await client.query('SELECT txid_current()::text AS xid')).rows[0].xid;
    const nonce = crypto.randomUUID();
    const sig = crypto.createHmac('sha256',secret).update(payloadFor(xid,nonce),'utf8').digest('hex');
    const result = await queryFor(xid,nonce,sig);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

test('signed RLS identity is transaction-bound, unspoofable via GUC, isolated and cleared on pooled reuse', async () => {
  assert.ok(adminUrl && runtimeUrl, 'isolated local runner must supply admin/runtime DSNs');
  const admin = new pg.Client(adminUrl);
  const ownerUrl = new URL(adminUrl);
  ownerUrl.username = 'karixo_migrator';
  const tableOwner = new pg.Client(ownerUrl.toString());
  const runtime = new pg.Client(runtimeUrl);
  const otherRuntime = new pg.Client(runtimeUrl);
  const pool = new pg.Pool({ connectionString: runtimeUrl, max: 2 });
  installRlsPoolHooks(pool);
  const database = drizzle(pool);
  let createdIdentityProfilesFixture = false;
  await Promise.all([admin.connect(), tableOwner.connect(), runtime.connect(), otherRuntime.connect()]);
  try {
    const { rows: [local] } = await admin.query("SELECT inet_server_addr() IS NULL AS socket_only, current_setting('listen_addresses') = '' AS no_tcp");
    assert.deepEqual(local, { socket_only: true, no_tcp: true });
    const runflareRoleContract=await admin.query(`SELECT r.rolinherit,r.rolcanlogin,r.rolsuper,r.rolbypassrls,
      r.rolreplication,r.rolcreaterole,r.rolcreatedb,d.datdba=r.oid AS owns_database,
      has_database_privilege(r.oid,d.oid,'CREATE') AS database_create,
      has_schema_privilege(r.oid,'public','CREATE') AS public_create,
      EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','karixo_ops') AND n.nspowner=r.oid) AS owns_schema,
      EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('public','karixo_ops') AND c.relowner=r.oid) AS owns_relation,
      EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS any_membership,
      pg_has_role(r.oid,'karixo_backend_api','MEMBER') AS backend_member,
      pg_has_role(r.oid,'karixo_worker','MEMBER') AS worker_member,
      pg_has_role(r.oid,'karixo_migrator','MEMBER') AS migrator_member
      FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=current_database()
      WHERE r.rolname='karixo_runtime'`);
    assert.deepEqual(runflareRoleContract.rows[0],{rolinherit:false,rolcanlogin:true,rolsuper:false,rolbypassrls:false,
      rolreplication:false,rolcreaterole:false,rolcreatedb:false,owns_database:false,database_create:false,public_create:false,
      owns_schema:false,owns_relation:false,any_membership:false,backend_member:false,worker_member:false,migrator_member:false},
      'runtime is exact non-owner NOSUPERUSER/NOBYPASSRLS/NOINHERIT with no CREATE or role membership');
    await assert.rejects(runtime.query('SET ROLE karixo_backend_api'),error=>error.code==='42501',
      'Runflare runtime cannot SET ROLE to the backend capability group');
    await admin.query(`INSERT INTO karixo_private.rls_signing_key(singleton,secret) VALUES(true,$1)
      ON CONFLICT(singleton) DO UPDATE SET secret=excluded.secret, updated_at=now()`, [secret]);
    const { rows: [acl] } = await admin.query(`SELECT
      has_schema_privilege('karixo_runtime','karixo_private','USAGE') AS runtime_schema_usage,
      has_table_privilege('karixo_runtime','karixo_private.rls_signing_key','SELECT') AS runtime_key_read,
      has_table_privilege('karixo_runtime','karixo_private.rls_signing_key','UPDATE') AS runtime_key_write,
      has_function_privilege('karixo_runtime','public.karixo_rls_verify_signature(text,text)','EXECUTE') AS runtime_verifier_exec,
      has_function_privilege('karixo_runtime','public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text)','EXECUTE') AS runtime_setter_exec,
      has_function_privilege('karixo_runtime','public.karixo_rls_context_ready()','EXECUTE') AS runtime_ready_exec`);
    assert.deepEqual(acl, { runtime_schema_usage: false, runtime_key_read: false, runtime_key_write: false,
      runtime_verifier_exec: false, runtime_setter_exec: true, runtime_ready_exec: true });
    const verifierNulls = await tableOwner.query(`SELECT
      public.karixo_rls_verify_signature(NULL,NULL) AS both_null,
      public.karixo_rls_verify_signature(NULL,'${'0'.repeat(64)}') AS null_payload,
      public.karixo_rls_verify_signature('payload',NULL) AS null_signature,
      public.karixo_rls_verify_signature('payload','not-hex') AS malformed_signature`);
    assert.deepEqual(verifierNulls.rows[0], { both_null: false, null_payload: false, null_signature: false, malformed_signature: false },
      'the shared verifier returns total false for NULL and malformed input');
    await assert.rejects(runtime.query('SELECT public.karixo_rls_verify_signature($1,$2)', ['payload','0'.repeat(64)]),
      /permission denied/i, 'runtime can call only the reviewed setter, never the key-checking verifier');
    await assert.rejects(runtime.query('SELECT secret FROM karixo_private.rls_signing_key'), /permission denied/i);
    assert.equal((await runtime.query('SELECT public.karixo_rls_context_ready() AS ready')).rows[0].ready, true);
    const { rows: [privacyReadiness] } = await runtime.query(`SELECT
      to_regprocedure('public.karixo_rls_set_user_identity(text,bigint,uuid,bigint,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_rls_verify_signature(text,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_auth_account_state(text,bigint,uuid,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_auth_webauthn_issue(text,text,text,text,bigint,bigint,uuid,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_auth_revoke_all_user_sessions(text,bigint,uuid,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_rls_append_activity_log(text,text,text,text,jsonb,bigint,uuid,text)') IS NOT NULL
      AND to_regprocedure('public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer)') IS NOT NULL
      AND to_regclass('karixo_ops.managed_target') IS NOT NULL
      AND (SELECT count(*) = 9 FROM unnest(ARRAY[
        'users','user_roles','user_webauthn_credentials','user_blocks','user_activity_logs',
        'auth_step_ups','webauthn_challenges','account_deletions','system_users'
      ]::text[]) AS expected(name)
      WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.oid=to_regclass(format('public.%I',expected.name)) AND c.relrowsecurity))
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.users'::regclass
        AND p.polname='karixo_users_self_or_staff_select'
        AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='karixo_runtime') = ANY(p.polroles))
      AND (SELECT relkind='v' AND relowner=(SELECT relowner FROM pg_catalog.pg_class WHERE oid='public.users'::regclass)
        FROM pg_catalog.pg_class WHERE oid='public.karixo_marketplace_specialist_accounts'::regclass)
      AND has_table_privilege(current_user,'public.karixo_marketplace_specialist_accounts','SELECT') AS ready`);
    assert.equal(privacyReadiness.ready,true,'production startup schema contract is present under actual runtime role');
    const { rows: [managedTargetAcl] } = await admin.query(`SELECT
      has_schema_privilege('karixo_runtime','karixo_ops','USAGE') AS runtime_schema_usage,
      has_table_privilege('karixo_runtime','karixo_ops.managed_target','INSERT') AS runtime_insert,
      has_table_privilege('karixo_runtime','karixo_ops.managed_target','UPDATE') AS runtime_update,
      has_column_privilege('karixo_runtime','karixo_ops.managed_target','target_id','SELECT') AS runtime_target_read,
      has_table_privilege('karixo_worker','karixo_ops.managed_target','INSERT') AS worker_insert,
      has_table_privilege('karixo_worker','karixo_ops.managed_target','UPDATE') AS worker_update,
      has_column_privilege('karixo_identity_job','karixo_ops.managed_target','database_oid','SELECT') AS identity_job_read,
      has_table_privilege('karixo_identity_job','karixo_ops.managed_target','UPDATE') AS identity_job_update`);
    assert.deepEqual(managedTargetAcl,{runtime_schema_usage:true,runtime_insert:false,runtime_update:false,runtime_target_read:true,
      worker_insert:false,worker_update:false,identity_job_read:true,identity_job_update:false},
      'managed-target marker is readable by approved principals only, with no write lane');
    const { rows: [userDeleteAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.users','DELETE') AS runtime_delete,
      has_table_privilege('karixo_backend_api','public.users','DELETE') AS backend_delete,
      has_table_privilege('karixo_identity_job','public.users','DELETE') AS identity_job_delete,
      has_table_privilege('karixo_identity_job','public.users','UPDATE') AS identity_job_update,
      has_column_privilege('karixo_identity_job','public.users','id','UPDATE') AS identity_job_id_update,
      has_function_privilege('karixo_identity_job','public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer)','EXECUTE') AS identity_job_lock_rpc,
      has_function_privilege('karixo_runtime','public.karixo_identity_job_lock_subject(uuid,text,text,integer,integer)','EXECUTE') AS runtime_lock_rpc,
      has_table_privilege('karixo_runtime','public.users','SELECT') AS runtime_select,
      has_table_privilege('karixo_runtime','public.users','INSERT') AS runtime_insert,
      has_table_privilege('karixo_runtime','public.users','UPDATE') AS runtime_update`);
    assert.deepEqual(userDeleteAcl, { runtime_delete: false, backend_delete: false, identity_job_delete: false,
      identity_job_update: false, identity_job_id_update: false, identity_job_lock_rpc: true, runtime_lock_rpc: false,
      runtime_select: true, runtime_insert: true, runtime_update: true },
      'identity job is SELECT-only on users; its row-lock capability is narrowly granted through the RPC');
    await assert.rejects(runtime.query('SELECT public.karixo_identity_job_lock_subject($1,$2,$3,$4,$5)',
      ['00000000-0000-4000-8000-000000000901','identity-lock-user','identity-lock-session',0,1]),
      error => error.code === '42501', 'runtime cannot execute the identity-job lock RPC');
    const { rows: [profileRelation] } = await admin.query("SELECT to_regclass('public.identity_profiles') AS relation");
    if (!profileRelation.relation) {
      await admin.query(`CREATE TABLE public.identity_profiles(
        user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
        version integer NOT NULL DEFAULT 1, state text NOT NULL DEFAULT 'UNVERIFIED')`);
      await admin.query('ALTER TABLE public.identity_profiles OWNER TO karixo_migrator');
      createdIdentityProfilesFixture = true;
    }
    const lockInvoice='00000000-0000-4000-8000-000000000901';
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active,is_verified)
      VALUES ('identity-lock-user','09990000991','specialist',true,true)`);
    await admin.query(`INSERT INTO public.sessions(id,user_id,token_hash,expires_at)
      VALUES ('identity-lock-session','identity-lock-user',$1,clock_timestamp()+interval '1 hour')`,
      [crypto.randomBytes(32).toString('hex')]);
    await admin.query("INSERT INTO public.identity_profiles(user_id,version,state) VALUES ('identity-lock-user',1,'UNVERIFIED')");
    await admin.query(`INSERT INTO public.identity_invoices(id,user_id,session_id,profile_version,claim_fingerprint,
      policy_version,terms_version,consented_at,total,status,track_id,bank_reference,paid_amount,paid_at,expires_at)
      VALUES ($1,'identity-lock-user','identity-lock-session',1,$2,'fixture-policy','fixture-terms',clock_timestamp(),100,
        'PROCESSING','identity-lock-track','identity-lock-bank',100,clock_timestamp(),clock_timestamp()+interval '1 hour')`,
      [lockInvoice,'a'.repeat(64)]);
    await admin.query('SET ROLE karixo_identity_job');
    try {
      const allowedLock=await admin.query('SELECT public.karixo_identity_job_lock_subject($1,$2,$3,$4,$5) AS locked',
        [lockInvoice,'identity-lock-user','identity-lock-session',0,1]);
      assert.equal(allowedLock.rows[0].locked,true,'the narrow RPC locks the live matching invoice/session/profile subject');
      const staleProfile=await admin.query('SELECT public.karixo_identity_job_lock_subject($1,$2,$3,$4,$5) AS locked',
        [lockInvoice,'identity-lock-user','identity-lock-session',0,2]);
      assert.equal(staleProfile.rows[0].locked,false,'the RPC rejects stale profile versions');
      await admin.query('RESET ROLE');
      await admin.query("UPDATE public.sessions SET revoked_at=clock_timestamp() WHERE id='identity-lock-session'");
      await admin.query('SET ROLE karixo_identity_job');
      const revokedSession=await admin.query('SELECT public.karixo_identity_job_lock_subject($1,$2,$3,$4,$5) AS locked',
        [lockInvoice,'identity-lock-user','identity-lock-session',0,1]);
      assert.equal(revokedSession.rows[0].locked,false,'the RPC rejects revoked sessions');
    } finally { await admin.query('RESET ROLE'); }
    const startup = spawnSync(process.execPath, ['scripts/startup-check.mjs'], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 15_000,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
        DATABASE_URL: runtimeUrl, DATABASE_SSL: 'disable', DATABASE_RLS_CONTEXT_ENABLED: 'true',
        DATABASE_RLS_CONTEXT_SECRET: secret.toString('hex'), NEXT_PUBLIC_SITE_URL: 'https://rls-fixture.invalid',
        KARIXO_STARTUP_DB_BUDGET_MS: '5000', KARIXO_STARTUP_REFERENCE_CHECK: 'false' },
    });
    assert.equal(startup.status, 0, startup.stderr);
    assert.match(startup.stdout, /database_ready/);
    assert.equal(startup.stdout.includes(secret.toString('hex')), false, 'preflight never logs signing key');
    const wrongRoleUrl = new URL('postgresql://karixo_migrator:fixture@127.0.0.1:65432/karixo?sslmode=disable');
    const wrongRoleStartup = spawnSync(process.execPath, ['scripts/startup-check.mjs'], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 15_000,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production',
        DATABASE_URL: wrongRoleUrl.toString(), DATABASE_SSL: 'disable', DATABASE_RLS_CONTEXT_ENABLED: 'true',
        DATABASE_RLS_CONTEXT_SECRET: secret.toString('hex'), NEXT_PUBLIC_SITE_URL: 'https://rls-fixture.invalid',
        AUTH_PASSWORD_PEPPER: 'fixture-pepper-16ch', NEXT_PUBLIC_USE_MOCK_API: 'false',
        KARIXO_RELEASE_SHA: 'a'.repeat(40), KARIXO_STARTUP_REFERENCE_CHECK: 'false' },
    });
    assert.equal(wrongRoleStartup.status, 2);
    assert.match(wrongRoleStartup.stderr, /runtime_database_role_required/);
    const mismatch = spawnSync(process.execPath, ['scripts/startup-check.mjs'], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 15_000,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
        DATABASE_URL: runtimeUrl, DATABASE_SSL: 'disable', DATABASE_RLS_CONTEXT_ENABLED: 'true',
        DATABASE_RLS_CONTEXT_SECRET: crypto.randomBytes(32).toString('hex'), NEXT_PUBLIC_SITE_URL: 'https://rls-fixture.invalid',
        KARIXO_STARTUP_DB_BUDGET_MS: '1000', KARIXO_STARTUP_REFERENCE_CHECK: 'false' },
    });
    assert.equal(mismatch.status, 3, mismatch.stderr);
    assert.match(mismatch.stderr, /rls_context_key_mismatch/);
    assert.equal(mismatch.stdout.includes(secret.toString('hex')), false);

    // Bootstrap without an RLS identity is limited to a known server-held
    // token hash and refuses expired, revoked, inactive, or unrelated users.
    const rawTokenA = crypto.randomBytes(32).toString('hex');
    const rawTokenB = crypto.randomBytes(32).toString('hex');
    const tokenHashA = crypto.createHash('sha256').update(rawTokenA).digest('hex');
    const tokenHashB = crypto.createHash('sha256').update(rawTokenB).digest('hex');
    const tokenHashExpired = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES
      ('bootstrap-a','09990000001','client',true),
      ('bootstrap-b','09990000002','client',false),
      ('bootstrap-staff','09990000003','admin',true)`);
    await admin.query(`INSERT INTO public.user_auth_credentials(user_id,password_hash,failed_login_attempts,locked_until)
      VALUES ('bootstrap-a','client-verifier',3,clock_timestamp()+interval '1 minute'),('bootstrap-b','disabled-verifier',0,NULL),('bootstrap-staff','staff-verifier',0,NULL)`);
    await admin.query('SET ROLE karixo_identity_job');
    try {
      await assert.rejects(admin.query("UPDATE public.users SET id=id WHERE id='bootstrap-a'"),
        error => error.code === '42501', 'identity job cannot directly UPDATE users even on a selected row');
    } finally { await admin.query('RESET ROLE'); }
    await assert.rejects(runtime.query("DELETE FROM public.users WHERE id='bootstrap-a'"),
      error => error.code === '42501', 'runtime cannot hard-delete an account or trigger its FK cascades');
    assert.equal((await admin.query("SELECT id FROM public.users WHERE id='bootstrap-a'")).rowCount, 1,
      'denied runtime delete leaves account and dependent auth/session records intact');
    for (const role of ['karixo_backend_api','karixo_identity_job']) {
      await admin.query(`SET ROLE ${role}`);
      try {
        await assert.rejects(admin.query("DELETE FROM public.users WHERE id='bootstrap-a'"),
          error => error.code === '42501', `${role} cannot hard-delete accounts`);
      } finally { await admin.query('RESET ROLE'); }
    }
    await admin.query(`INSERT INTO public.sessions(id,user_id,token_hash,expires_at) VALUES
      ('bootstrap-session-a','bootstrap-a',$1,clock_timestamp()+interval '1 hour'),
      ('bootstrap-session-b','bootstrap-b',$2,clock_timestamp()+interval '1 hour'),
      ('bootstrap-expired','bootstrap-a',$3,clock_timestamp()-interval '1 second')`, [tokenHashA, tokenHashB, tokenHashExpired]);
    await runtime.query('BEGIN');
    const { rows: [{ xid: oneUseXid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    const oneUseNonce=crypto.randomUUID();
    const oneUsePayload=`karixo.auth.account.state_by_id.v1|${oneUseXid}|${oneUseNonce}|bootstrap-a`;
    const oneUseSignature=crypto.createHmac('sha256',secret).update(oneUsePayload,'utf8').digest('hex');
    const firstSignedRead=await runtime.query('SELECT * FROM public.karixo_auth_account_state_by_id($1,$2::bigint,$3::uuid,$4)',
      ['bootstrap-a',oneUseXid,oneUseNonce,oneUseSignature]);
    assert.equal(firstSignedRead.rowCount,1,'a fresh signature permits its fixed-purpose RPC once');
    await runtime.query('SAVEPOINT signed_replay');
    await assert.rejects(runtime.query('SELECT * FROM public.karixo_auth_account_state_by_id($1,$2::bigint,$3::uuid,$4)',
      ['bootstrap-a',oneUseXid,oneUseNonce,oneUseSignature]),error=>error.code==='42501',
      'the same valid HMAC and nonce cannot be replayed inside the same xid');
    await runtime.query('ROLLBACK TO SAVEPOINT signed_replay');
    await runtime.query('COMMIT');

    // Nonce consumption and RPC effects follow PostgreSQL savepoint semantics:
    // replay is rejected while the first call remains in the transaction, but
    // rolling back to a point before it removes both the nonce row and session.
    // The same proof is then accepted again in the still-live XID.
    const savepointSessionId=`nonce-savepoint-${crypto.randomUUID()}`;
    const savepointTokenHash=crypto.randomBytes(32).toString('hex');
    const savepointExpiresAt=Date.now()+60*60*1000;
    await runtime.query('BEGIN');
    const { rows: [{ xid: savepointXid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    const savepointNonce=crypto.randomUUID();
    const savepointPayload=`karixo.auth.session.create.v1|${savepointXid}|${savepointNonce}|${savepointSessionId}|bootstrap-a|${savepointTokenHash}|${savepointExpiresAt}`;
    const savepointSignature=crypto.createHmac('sha256',secret).update(savepointPayload,'utf8').digest('hex');
    const createSavepointSession=()=>runtime.query('SELECT public.karixo_auth_create_session($1,$2,$3,$4,NULL,NULL,$5::bigint,$6::uuid,$7)',
      [savepointSessionId,'bootstrap-a',savepointTokenHash,savepointExpiresAt,savepointXid,savepointNonce,savepointSignature]);
    await runtime.query('SAVEPOINT before_signed_effect');
    await createSavepointSession();
    assert.equal((await runtime.query('SELECT session_id FROM public.karixo_authenticate_session($1)',[savepointTokenHash])).rowCount,1,
      'first signed RPC call creates a session visible in its transaction');
    await runtime.query('SAVEPOINT before_signed_replay');
    await assert.rejects(createSavepointSession(),error=>error.code==='42501',
      'ordinary replay is rejected while the first nonce consumption remains');
    await runtime.query('ROLLBACK TO SAVEPOINT before_signed_replay');
    await runtime.query('ROLLBACK TO SAVEPOINT before_signed_effect');
    assert.equal((await runtime.query('SELECT session_id FROM public.karixo_authenticate_session($1)',[savepointTokenHash])).rowCount,0,
      'rolling back before the first RPC removes its database effect');
    const { rows: [{ xid: savepointXidAfterRollback }] } = await runtime.query('SELECT txid_current()::text AS xid');
    assert.equal(savepointXidAfterRollback,savepointXid,'savepoint rollback keeps the top-level transaction XID');
    await createSavepointSession();
    assert.equal((await runtime.query('SELECT session_id FROM public.karixo_authenticate_session($1)',[savepointTokenHash])).rowCount,1,
      'the same proof may be consumed again after rollback removed its earlier effect');
    await runtime.query('COMMIT');
    assert.equal((await admin.query('SELECT id FROM public.sessions WHERE id=$1',[savepointSessionId])).rowCount,1,
      'only the retry after savepoint rollback persists at commit');

    const { rows: [bootstrapped] } = await runtime.query(`SELECT session_id,account->>'id' AS user_id,
      account ? 'passwordHash' AS includes_password_verifier,
      account ? 'passwordUpdatedAt' AS includes_password_metadata,
      account ? 'failedLoginAttempts' AS includes_lockout_counter,
      account ? 'lockedUntil' AS includes_lockout_timestamp,
      account ? 'otpCode' AS includes_otp_secret, account ? 'otpExpiresAt' AS includes_otp_expiry,
      account ? 'refreshToken' AS includes_refresh_token
      FROM public.karixo_authenticate_session($1)`, [tokenHashA]);
    assert.deepEqual(bootstrapped, { session_id: 'bootstrap-session-a', user_id: 'bootstrap-a',
      includes_password_verifier: false, includes_password_metadata: false,
      includes_lockout_counter: false, includes_lockout_timestamp: false,
      includes_otp_secret: false, includes_otp_expiry: false, includes_refresh_token: false });
    const { rows: [passwordAcl] } = await admin.query(`SELECT
      EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec,
      has_function_privilege('authenticated','public.karixo_rls_own_staff_password_verifier()','EXECUTE') AS authenticated_exec,
      has_function_privilege('karixo_runtime','public.karixo_rls_own_staff_password_verifier()','EXECUTE') AS runtime_exec
      FROM pg_catalog.pg_proc p WHERE p.oid='public.karixo_rls_own_staff_password_verifier()'::regprocedure`);
    assert.deepEqual(passwordAcl, { public_exec: false, authenticated_exec: false, runtime_exec: true });
    const ownVerifier = await withRlsUserTransaction(database, { kind: 'user', subject: 'bootstrap-staff' }, tx =>
      tx.execute(sql`SELECT public.karixo_rls_own_staff_password_verifier() AS verifier`));
    assert.equal(ownVerifier.rows[0].verifier, 'staff-verifier', 'staff identity retrieves only its own verifier through the scoped function');
    const nonStaffVerifier = await withRlsUserTransaction(database, { kind: 'user', subject: 'bootstrap-a' }, tx =>
      tx.execute(sql`SELECT public.karixo_rls_own_staff_password_verifier() AS verifier`));
    assert.equal(nonStaffVerifier.rows[0].verifier, null, 'non-staff identity cannot retrieve a staff verifier');
    assert.equal((await runtime.query('SELECT 1 FROM public.karixo_authenticate_session($1)', [tokenHashB])).rowCount, 0);
    assert.equal((await runtime.query('SELECT 1 FROM public.karixo_authenticate_session($1)', [tokenHashExpired])).rowCount, 0);
    assert.equal((await runtime.query("SELECT 1 FROM public.karixo_authenticate_session($1)", [crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex')])).rowCount, 0);
    await admin.query("UPDATE public.sessions SET revoked_at=clock_timestamp() WHERE id='bootstrap-session-a'");
    assert.equal((await runtime.query('SELECT 1 FROM public.karixo_authenticate_session($1)', [tokenHashA])).rowCount, 0);
    await admin.query("DELETE FROM public.users WHERE id IN ('bootstrap-a','bootstrap-b','bootstrap-staff')");

    // Runtime has no direct table-level or column-level access to password,
    // OTP, recovery, or TOTP material. Only bounded, signed operations work.
    const authFixtures = [`account_auth_a_${crypto.randomUUID()}`, `account_auth_b_${crypto.randomUUID()}`, `account_auth_staff_${crypto.randomUUID()}`];
    const [authA, authB, authStaff] = authFixtures;
    const recoveryHashA = crypto.randomBytes(32).toString('hex');
    const recoveryHashB = crypto.randomBytes(32).toString('hex');
    const staffCipher = `ciphertext-${crypto.randomUUID()}`;
    await admin.query(`INSERT INTO public.users(id,phone,username,role,is_active) VALUES
      ($1,'09990000011',NULL,'client',true),($2,'09990000012',NULL,'client',true),($3,'09990000013','staff-auth-fixture','admin',true)`, authFixtures);
    const savedCardA=crypto.randomUUID(), savedCardB=crypto.randomUUID();
    await admin.query(`INSERT INTO public.payment_methods(id,user_id,bank_name,card_holder_name,masked_pan,pan_hash,verification_status,is_default)
      VALUES ($1,$2,'Bank A','Owner A','****0001','fixture-pan-hash-a','approved',true),
        ($3,$4,'Bank B','Owner B','****0002','fixture-pan-hash-b','approved',true)`,[savedCardA,authA,savedCardB,authB]);
    const uploadIntentA=crypto.randomUUID(), uploadIntentB=crypto.randomUUID();
    await admin.query(`INSERT INTO public.direct_upload_intents(id,owner_user_id,folder,object_key,content_type,byte_size,sha256,expires_at)
      VALUES ($1,$2,'avatars',$3,'image/png',100,repeat('a',64),clock_timestamp()+interval '3 minutes'),
        ($4,$5,'avatars',$6,'image/png',100,repeat('b',64),clock_timestamp()+interval '3 minutes')`,
      [uploadIntentA,authA,`avatars/fixture/${uploadIntentA}.png`,uploadIntentB,authB,`avatars/fixture/${uploadIntentB}.png`]);
    const reportA=crypto.randomUUID(), reportB=crypto.randomUUID();
    await admin.query(`INSERT INTO public.reports(id,reporter_id,entity_type,entity_id,reported_user_id,category,description,status)
      VALUES ($1,$2,'user',$3,$3,'fraud','Private report A','pending'),($4,$5,'offer',$6,$2,'other','Private report B','pending')`,
      [reportA,authA,authB,reportB,authB,'fixture-offer-report']);
    const docOwnerA = `document_owner_a_${crypto.randomUUID()}`;
    const docOwnerB = `document_owner_b_${crypto.randomUUID()}`;
    const docUnrelatedSpecialist = `document_unrelated_specialist_${crypto.randomUUID()}`;
    const docModerator = `document_moderator_${crypto.randomUUID()}`;
    const docSupport = `document_support_${crypto.randomUUID()}`;
    const docFinance = `document_finance_${crypto.randomUUID()}`;
    await admin.query(`INSERT INTO public.users(id,phone,username,role,is_active) VALUES
      ($1,'09990000021',NULL,'specialist',true),($2,'09990000022',NULL,'specialist',true),
      ($3,'09990000025',NULL,'specialist',true),($4,'09990000023','document-moderator','moderator',true),
      ($5,'09990000024','document-support','support_agent',true),($6,'09990000026','document-finance','financial_manager',true)`,
      [docOwnerA,docOwnerB,docUnrelatedSpecialist,docModerator,docSupport,docFinance]);
    await admin.query(`INSERT INTO public.specialist_profiles(id,user_id) VALUES
      ($1,$2),($3,$4),($5,$6)`,[`doc-profile-${docOwnerA}`,docOwnerA,`doc-profile-${docOwnerB}`,docOwnerB,
      `doc-profile-${docUnrelatedSpecialist}`,docUnrelatedSpecialist]);
    const bankCardA=crypto.randomUUID(), bankCardB=crypto.randomUUID();
    await admin.query(`INSERT INTO public.specialist_bank_cards(id,specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status,is_default)
      VALUES ($1,$2,'Bank A','Specialist A','****1201','fixture-bank-hash-a','IR000000000000000000000000','approved',true),
        ($3,$4,'Bank B','Specialist B','****1202','fixture-bank-hash-b','IR111111111111111111111111','approved',true)`,
      [bankCardA,`doc-profile-${docOwnerA}`,bankCardB,`doc-profile-${docOwnerB}`]);
    await admin.query("INSERT INTO public.client_profiles(id,user_id) VALUES ($1,$2)",[`file-client-${docOwnerB}`,docOwnerB]);
    await admin.query("INSERT INTO public.categories(id,name,slug) VALUES ($1,'Stored file fixture',$2)",[`file-category-${docOwnerB}`,`file-category-${docOwnerB}`]);
    const docA = crypto.randomUUID(), docB = crypto.randomUUID();
    const favoriteA = crypto.randomUUID(), favoriteB = crypto.randomUUID();
    await admin.query(`INSERT INTO public.favorites(id,user_id,specialist_id) VALUES
      ($1,$2,$3),($4,$5,$6)`,[favoriteA,docOwnerA,`doc-profile-${docOwnerB}`,favoriteB,docOwnerB,`doc-profile-${docOwnerA}`]);
    const fileA = crypto.randomUUID(), fileB = crypto.randomUUID(), fileUnlinked = crypto.randomUUID(), publicFileA = crypto.randomUUID(), publicRequestFile = crypto.randomUUID(), privateRequestFile = crypto.randomUUID();
    await admin.query(`INSERT INTO public.stored_files(id,owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES ($1,$2,'documents','documents/private-a.pdf','documents','application/pdf',123,'private'),
        ($3,$4,'documents','documents/private-b.pdf','documents','application/pdf',124,'private'),
        ($5,$4,'documents','documents/unlinked.pdf','documents','application/pdf',126,'private'),
        ($6,$2,'avatars','avatars/public-a.png','avatars','image/png',125,'public'),
        ($7,$2,'attachments','requests/public-a.pdf','requests','application/pdf',127,'public'),
        ($8,$2,'attachments','requests/private-a.pdf','requests','application/pdf',128,'private')`,
      [fileA,docOwnerA,fileB,docOwnerB,fileUnlinked,publicFileA,publicRequestFile,privateRequestFile]);
    await admin.query(`INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,status,selected_specialist_id,attachments)
      VALUES ($1,$2,$3,$4,'File visibility fixture','Request attachment visibility','specialist_selected',$5,jsonb_build_array($6::text))`,
      [`file-request-${docOwnerB}`,`file-client-${docOwnerB}`,docOwnerB,`file-category-${docOwnerB}`,
        `doc-profile-${docOwnerA}`,`/api/files/${privateRequestFile}`]);
    await admin.query(`INSERT INTO public.verification_documents(id,specialist_id,document_type,file_url,status)
      VALUES ($1,$2,'national_card',$3,'pending'),($4,$5,'license',$6,'approved')`,
      [docA,`doc-profile-${docOwnerA}`,`/api/files/${fileA}`,docB,`doc-profile-${docOwnerB}`,`/api/files/${fileB}`]);
    await admin.query(`INSERT INTO public.client_profiles(id,user_id,national_code,birth_date,postal_code,total_spent,address) VALUES
      ($1,$2,'0000000001','1990-01-01','1234567890','999999','Owner A private address'),
      ($3,$4,'0000000002','1991-01-01','0987654321','888888','Owner B private address')`, [`profile-${authA}`,authA,`profile-${authB}`,authB]);
    await admin.query(`INSERT INTO public.user_auth_credentials(user_id,password_hash) VALUES ($1,'fixture-verifier')`, [authStaff]);
    await admin.query(`INSERT INTO public.recovery_codes(user_id,code_hash) VALUES ($1,$3),($2,$4)`, [authA,authB,recoveryHashA,recoveryHashB]);
    await admin.query(`INSERT INTO public.totp_secrets(user_id,secret_encrypted,enabled_at) VALUES ($1,$2,now())`, [authStaff,staffCipher]);
    const {rows:[credentialAcl]} = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.user_auth_credentials','SELECT') AS password_read,
      has_table_privilege('karixo_runtime','public.user_auth_credentials','INSERT') AS password_insert,
      has_table_privilege('karixo_runtime','public.user_auth_credentials','UPDATE') AS password_update,
      has_table_privilege('karixo_runtime','public.otp_challenges','SELECT') AS otp_read,
      has_table_privilege('karixo_runtime','public.otp_challenges','INSERT') AS otp_insert,
      has_table_privilege('karixo_runtime','public.recovery_codes','SELECT') AS recovery_read,
      has_table_privilege('karixo_runtime','public.totp_secrets','SELECT') AS totp_read,
      has_table_privilege('karixo_backend_api','public.user_auth_credentials','SELECT') AS backend_password_read,
      has_table_privilege('karixo_backend_api','public.otp_challenges','SELECT') AS backend_otp_read,
      has_table_privilege('karixo_backend_api','public.recovery_codes','SELECT') AS backend_recovery_read,
      has_table_privilege('karixo_backend_api','public.totp_secrets','SELECT') AS backend_totp_read,
      EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass AND attname='password_hash' AND NOT attisdropped) AS legacy_hash`);
    assert.deepEqual(credentialAcl,{password_read:false,password_insert:false,password_update:false,otp_read:false,otp_insert:false,recovery_read:false,totp_read:false,
      backend_password_read:false,backend_otp_read:false,backend_recovery_read:false,backend_totp_read:false,legacy_hash:false});

    const {rows:[profileAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.client_profiles','SELECT') AS table_select,
      has_column_privilege('karixo_runtime','public.client_profiles','id','SELECT') AS id_select,
      has_column_privilege('karixo_runtime','public.client_profiles','national_code','SELECT') AS national_code_select,
      has_column_privilege('karixo_runtime','public.client_profiles','birth_date','SELECT') AS birth_date_select,
      has_column_privilege('karixo_runtime','public.client_profiles','postal_code','SELECT') AS postal_code_select,
      has_column_privilege('karixo_runtime','public.client_profiles','total_spent','SELECT') AS total_spent_select,
      has_column_privilege('karixo_runtime','public.client_profiles','total_spent','UPDATE') AS total_spent_update,
      has_column_privilege('karixo_runtime','public.client_profiles','national_code','UPDATE') AS national_code_update`);
    assert.deepEqual(profileAcl,{table_select:false,id_select:true,national_code_select:false,birth_date_select:false,postal_code_select:false,
      total_spent_select:false,total_spent_update:false,national_code_update:true},'client PII and financial aggregates are not directly readable; only safe columns and erasure-nullification can be used');
    assert.equal((await runtime.query('SELECT id FROM public.client_profiles ORDER BY id')).rowCount,0,'an unscoped runtime connection cannot read another account profile');
    await assert.rejects(runtime.query('SELECT national_code FROM public.client_profiles WHERE user_id=$1',[authA]),/permission denied/i);
    const ownClientProfile=await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`SELECT id,address FROM public.client_profiles ORDER BY id`));
    assert.deepEqual(ownClientProfile.rows,[{id:`profile-${authA}`,address:'Owner A private address'}],'owner sees only its own safe profile fields');
    const otherClientProfile=await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`SELECT id,address FROM public.client_profiles ORDER BY id`));
    assert.deepEqual(otherClientProfile.rows,[{id:`profile-${authB}`,address:'Owner B private address'}],'cross-user row reads are filtered by transaction-bound identity');

    const {rows:[documentAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.verification_documents','SELECT') AS runtime_select,
      has_table_privilege('karixo_runtime','public.verification_documents','DELETE') AS runtime_delete,
      has_column_privilege('karixo_runtime','public.verification_documents','file_url','SELECT') AS runtime_file_url,
      has_column_privilege('karixo_runtime','public.verification_documents','reviewed_by','UPDATE') AS runtime_review,
      EXISTS(SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec,
      has_function_privilege('authenticated','public.karixo_profile_public_certificate_count(text)','EXECUTE') AS authenticated_exec,
      has_function_privilege('karixo_runtime','public.karixo_profile_public_certificate_count(text)','EXECUTE') AS runtime_exec
      FROM pg_catalog.pg_proc p WHERE p.oid='public.karixo_profile_public_certificate_count(text)'::regprocedure`);
    assert.deepEqual(documentAcl,{runtime_select:true,runtime_delete:false,runtime_file_url:true,runtime_review:true,public_exec:false,authenticated_exec:false,runtime_exec:true},
      'document reads and review writes are gated by row policy while table deletes and anonymous raw function execution are denied');
    assert.equal((await runtime.query('SELECT id FROM public.verification_documents')).rowCount,0,
      'missing transaction identity cannot read private verification documents');
    const {rows:[storedFileAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.stored_files','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.stored_files','owner_user_id','INSERT') AS can_insert,
      has_table_privilege('karixo_runtime','public.stored_files','UPDATE') AS can_update,
      has_table_privilege('karixo_runtime','public.stored_files','DELETE') AS can_delete,
      has_function_privilege('authenticated','public.karixo_rls_stored_file_visible(uuid,text,text,text,text,text)','EXECUTE') AS browser_can_check`);
    assert.deepEqual(storedFileAcl,{can_select:true,can_insert:true,can_update:false,can_delete:false,browser_can_check:false},
      'object catalog allows only scoped read/creation and its policy helper is not exposed to browser roles');
    const {rows:[favoriteAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.favorites','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.favorites','user_id','INSERT') AS can_insert,
      has_table_privilege('karixo_runtime','public.favorites','UPDATE') AS can_update,
      has_table_privilege('karixo_runtime','public.favorites','DELETE') AS can_delete`);
    assert.deepEqual(favoriteAcl,{can_select:true,can_insert:true,can_update:false,can_delete:true},
      'favorites allow owner-scoped create/remove only; updates and browser SQL are denied');
    assert.equal((await runtime.query('SELECT id FROM public.favorites')).rowCount,0,
      'missing identity cannot enumerate users’ favorites');
    const ownerFavorites=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`SELECT id,user_id,specialist_id FROM public.favorites ORDER BY id`));
    assert.deepEqual(ownerFavorites.rows,[{id:favoriteA,user_id:docOwnerA,specialist_id:`doc-profile-${docOwnerB}`}],
      'favorite owner can read only their own saved specialist');
    const otherFavorites=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerB},tx=>tx.execute(sql`SELECT id FROM public.favorites WHERE id=${favoriteA}`));
    assert.equal(otherFavorites.rowCount,0,'cross-user favorite lookup is filtered by PostgreSQL');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.favorites(user_id,specialist_id) VALUES (${docOwnerB},${`doc-profile-${docOwnerA}`})`)),
      error=>(error.cause?.code??error.code)==='42501','favorite owner cannot forge another user’s saved state');
    const ownFavorite=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.favorites(user_id,specialist_id) VALUES (${docOwnerA},${`doc-profile-${docUnrelatedSpecialist}`}) RETURNING id`));
    assert.equal(ownFavorite.rowCount,1,'owner-scoped favorite creation is preserved');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`DELETE FROM public.favorites WHERE id=${favoriteA}`))).rowCount,1,
      'owner can remove their saved specialist');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docOwnerB},tx=>tx.execute(sql`DELETE FROM public.favorites WHERE id=${favoriteA}`))).rowCount,0,
      'foreign favorite delete affects no rows');
    const {rows:[paymentMethodAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.payment_methods','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.payment_methods','user_id','INSERT') AS can_insert,
      has_column_privilege('karixo_runtime','public.payment_methods','is_default','UPDATE') AS can_set_default,
      has_column_privilege('karixo_runtime','public.payment_methods','bank_name','UPDATE') AS can_edit_card,
      has_table_privilege('karixo_runtime','public.payment_methods','DELETE') AS can_delete`);
    assert.deepEqual(paymentMethodAcl,{can_select:true,can_insert:true,can_set_default:true,can_edit_card:false,can_delete:true},
      'saved-card owner can create/read/remove and change only default state');
    assert.equal((await runtime.query('SELECT id FROM public.payment_methods')).rowCount,0,
      'missing identity cannot enumerate saved payment cards');
    const ownCards=await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`SELECT id,user_id,pan_hash FROM public.payment_methods ORDER BY id`));
    assert.deepEqual(ownCards.rows,[{id:savedCardA,user_id:authA,pan_hash:'fixture-pan-hash-a'}],
      'card owner reads their own saved payment method only');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`SELECT id FROM public.payment_methods WHERE id=${savedCardA}`))).rowCount,0,
      'another user cannot read the saved payment method or its PAN hash');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`UPDATE public.payment_methods SET is_default=true WHERE id=${savedCardA}`))).rowCount,0,
      'foreign default switch affects no payment method');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`
      INSERT INTO public.payment_methods(user_id,bank_name,card_holder_name,masked_pan,pan_hash)
      VALUES (${authB},'Forged bank','Forged owner','****9999','fixture-forged-hash')`)),
      error=>(error.cause?.code??error.code)==='42501','card owner cannot insert saved payment data for another account');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`UPDATE public.payment_methods SET bank_name='Forged' WHERE id=${savedCardA}`)),
      error=>(error.cause?.code??error.code)==='42501','saved card metadata cannot be altered through a direct update');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`UPDATE public.payment_methods SET is_default=false WHERE id=${savedCardA}`))).rowCount,1,
      'owner may change only the is-default state');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`DELETE FROM public.payment_methods WHERE id=${savedCardA}`))).rowCount,1,
      'owner may remove their saved card');
    const {rows:[reportAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.reports','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.reports','reporter_id','INSERT') AS can_insert,
      has_column_privilege('karixo_runtime','public.reports','status','UPDATE') AS can_review,
      has_column_privilege('karixo_runtime','public.reports','created_at','INSERT') AS can_forge_timestamp,
      has_table_privilege('karixo_runtime','public.reports','DELETE') AS can_delete`);
    assert.deepEqual(reportAcl,{can_select:true,can_insert:true,can_review:true,can_forge_timestamp:false,can_delete:false},
      'report rows allow owner submission and permission-gated staff review only');
    assert.equal((await runtime.query('SELECT id FROM public.reports')).rowCount,0,
      'missing identity cannot enumerate private abuse reports');
    const ownReports=await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`SELECT id,reporter_id,description FROM public.reports`));
    assert.deepEqual(ownReports.rows,[{id:reportA,reporter_id:authA,description:'Private report A'}],
      'reporter can read only their own abuse report');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`SELECT id FROM public.reports WHERE id=${reportA}`))).rowCount,0,
      'reported user cannot see the reporter or report evidence');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docSupport},tx=>tx.execute(sql`SELECT id FROM public.reports`))).rowCount,0,
      'support without reports.manage cannot review reports');
    const moderatorReports=await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`SELECT id FROM public.reports ORDER BY id`));
    assert.deepEqual(moderatorReports.rows.map(row=>row.id).sort(),[reportA,reportB].sort(),
      'moderator permission grants the report-review lane');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`
      INSERT INTO public.reports(reporter_id,entity_type,entity_id,reported_user_id,category,description,status)
      VALUES (${authB},'user',${authA},${authA},'fraud','forged report','pending')`)),
      error=>(error.cause?.code??error.code)==='42501','reporter cannot forge another user’s report ownership');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`
      INSERT INTO public.reports(reporter_id,entity_type,entity_id,reported_user_id,category,description,status)
      VALUES (${authA},'user',${authA},${authA},'fraud','self-target report','pending')`)),
      error=>(error.cause?.code??error.code)==='42501','reporter cannot report themself');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`UPDATE public.reports SET status='resolved' WHERE id=${reportA}`))).rowCount,0,
      'reporter cannot modify a report outcome');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`UPDATE public.reports SET status='resolved',reviewed_by=${docModerator},review_note='Reviewed',reviewed_at=clock_timestamp() WHERE id=${reportA}`))).rowCount,1,
      'authorized moderator can update only report-review columns');
    const {rows:[directIntentAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.direct_upload_intents','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.direct_upload_intents','owner_user_id','INSERT') AS can_insert,
      has_column_privilege('karixo_runtime','public.direct_upload_intents','status','UPDATE') AS can_update_status,
      has_column_privilege('karixo_runtime','public.direct_upload_intents','owner_user_id','UPDATE') AS can_reassign_owner,
      has_table_privilege('karixo_runtime','public.direct_upload_intents','DELETE') AS can_delete`);
    assert.deepEqual(directIntentAcl,{can_select:true,can_insert:true,can_update_status:true,can_reassign_owner:false,can_delete:false},
      'direct upload intents allow scoped create/read/lifecycle updates only');
    assert.equal((await runtime.query('SELECT id FROM public.direct_upload_intents')).rowCount,0,
      'missing identity cannot enumerate staged object keys or hashes');
    const ownerIntents=await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`SELECT id,owner_user_id FROM public.direct_upload_intents`));
    assert.deepEqual(ownerIntents.rows,[{id:uploadIntentA,owner_user_id:authA}],
      'intent owner can see only their staged upload');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`SELECT id FROM public.direct_upload_intents WHERE id=${uploadIntentA}`))).rowCount,0,
      'cross-user staged-upload lookup is filtered');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>tx.execute(sql`UPDATE public.direct_upload_intents SET status='published' WHERE id=${uploadIntentA}`))).rowCount,0,
      'foreign upload intent cannot be finalized');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`
      INSERT INTO public.direct_upload_intents(owner_user_id,folder,object_key,content_type,byte_size,sha256,expires_at)
      VALUES (${authB},'avatars',${`avatars/forged/${crypto.randomUUID()}.png`},'image/png',100,repeat('c',64),clock_timestamp()+interval '3 minutes')`)),
      error=>(error.cause?.code??error.code)==='42501','caller cannot create an upload intent for another account');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>tx.execute(sql`UPDATE public.direct_upload_intents SET status='processing' WHERE id=${uploadIntentA}`))).rowCount,1,
      'owner can advance their direct upload lifecycle');
    const anonymousFileRows=await runtime.query('SELECT id FROM public.stored_files ORDER BY id');
    assert.deepEqual(anonymousFileRows.rows,[{id:publicRequestFile},{id:publicFileA}].sort((a,b)=>a.id.localeCompare(b.id)),
      'an unscoped runtime query sees only explicitly public media, not any private object key');
    const ownerFileRows=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`SELECT id,object_key FROM public.stored_files ORDER BY id`));
    assert.deepEqual(ownerFileRows.rows.sort((a,b)=>a.id.localeCompare(b.id)),[{id:fileA,object_key:'documents/private-a.pdf'},{id:publicFileA,object_key:'avatars/public-a.png'},{id:publicRequestFile,object_key:'requests/public-a.pdf'},{id:privateRequestFile,object_key:'requests/private-a.pdf'}].sort((a,b)=>a.id.localeCompare(b.id)),
      'file owner sees their private document and public media, but not another specialist’s object key');
    const supportFileRows=await withRlsUserTransaction(database,{kind:'user',subject:docSupport},tx=>tx.execute(sql`SELECT id FROM public.stored_files WHERE visibility='private'`));
    assert.equal(supportFileRows.rowCount,0,'support without verification permission cannot enumerate private files');
    const {rows:[bankCardAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.specialist_bank_cards','SELECT') AS can_select,
      has_column_privilege('karixo_runtime','public.specialist_bank_cards','specialist_id','INSERT') AS can_insert,
      has_column_privilege('karixo_runtime','public.specialist_bank_cards','is_default','UPDATE') AS can_set_default,
      has_column_privilege('karixo_runtime','public.specialist_bank_cards','iban','UPDATE') AS can_change_iban,
      has_table_privilege('karixo_runtime','public.specialist_bank_cards','DELETE') AS can_delete`);
    assert.deepEqual(bankCardAcl,{can_select:true,can_insert:true,can_set_default:true,can_change_iban:false,can_delete:true},
      'bank-card rows are readable only by owner or finance staff; owner writes cannot alter destination metadata');
    assert.equal((await runtime.query('SELECT id FROM public.specialist_bank_cards')).rowCount,0,
      'missing identity cannot enumerate bank destinations');
    const ownerBankCards=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`SELECT id,iban FROM public.specialist_bank_cards ORDER BY id`));
    assert.deepEqual(ownerBankCards.rows,[{id:bankCardA,iban:'IR000000000000000000000000'}],
      'specialist can read their own payout destination only');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docOwnerB},tx=>tx.execute(sql`SELECT id FROM public.specialist_bank_cards WHERE id=${bankCardA}`))).rowCount,0,
      'cross-specialist bank destination read is filtered');
    const financeBankCards=await withRlsUserTransaction(database,{kind:'user',subject:docFinance},tx=>tx.execute(sql`SELECT id FROM public.specialist_bank_cards ORDER BY id`));
    assert.deepEqual(financeBankCards.rows.map(row=>row.id).sort(),[bankCardA,bankCardB].sort(),
      'finance staff retains the cross-user payout review lane');
    const moderationBankCards=await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`SELECT id FROM public.specialist_bank_cards`));
    assert.equal(moderationBankCards.rowCount,0,'document reviewer permissions do not grant access to payout destinations');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.specialist_bank_cards(specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status)
      VALUES (${`doc-profile-${docOwnerB}`},'Forged','Other','****9999','forged-bank-hash','IR222222222222222222222222','approved')`)),
      error=>(error.cause?.code??error.code)==='42501','specialist cannot insert a payout destination for a different owner');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`UPDATE public.specialist_bank_cards SET iban='IR333333333333333333333333' WHERE id=${bankCardA}`)),
      error=>(error.cause?.code??error.code)==='42501','specialist cannot rewrite payout destination data with direct SQL');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`UPDATE public.specialist_bank_cards SET is_default=false WHERE id=${bankCardA}`))).rowCount,1,
      'owner may change their own default-card flag');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:docOwnerB},tx=>tx.execute(sql`DELETE FROM public.specialist_bank_cards WHERE id=${bankCardA}`))).rowCount,0,
      'foreign owner cannot delete a bank destination');
    const unrelatedRequestRows=await withRlsUserTransaction(database,{kind:'user',subject:docUnrelatedSpecialist},tx=>tx.execute(sql`SELECT id FROM public.stored_files WHERE id=${privateRequestFile}`));
    assert.equal(unrelatedRequestRows.rowCount,0,'an unrelated specialist cannot enumerate another client’s private request attachment');
    const reviewerFileRows=await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`SELECT id FROM public.stored_files ORDER BY id`));
    assert.deepEqual(reviewerFileRows.rows.map(row=>row.id).sort(),[fileA,fileB,publicFileA,publicRequestFile].sort(),
      'document reviewer sees only submitted evidence files and public media, not unrelated private uploads');
    const backendRoleExists=await admin.query("SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api'");
    if (backendRoleExists.rowCount) {
      await admin.query('BEGIN');
      try {
        await admin.query('SET LOCAL ROLE karixo_backend_api');
        const xid=(await admin.query('SELECT txid_current()::text AS xid')).rows[0].xid;
        const proof=signRlsUserIdentity({kind:'user',subject:docOwnerA},xid);
        await admin.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
          [proof.subject,proof.issuedAt,proof.nonce,proof.transactionId,proof.signature]);
        const backendRows=await admin.query('SELECT id FROM public.stored_files ORDER BY id');
        assert.deepEqual(backendRows.rows.map(row=>row.id).sort(),[fileA,publicFileA,publicRequestFile,privateRequestFile].sort(),
          'independent backend role path accepts verified transaction identity and enforces file row policy');
        await admin.query('COMMIT');
      } catch (error) { await admin.query('ROLLBACK'); throw error; }
    }
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.stored_files(owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES (${docOwnerB},'documents','documents/forged.pdf','documents','application/pdf',100,'private')`)),
      error=>(error.cause?.code??error.code)==='42501','file owner cannot insert another user’s file metadata');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.stored_files(owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES (${docOwnerA},'documents','documents/public.pdf','documents','application/pdf',100,'public')`)),
      error=>(error.cause?.code??error.code)==='42501','private document upload cannot be published through direct SQL');
    const validPublicUpload=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.stored_files(owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES (${docOwnerA},'attachments',${`general/${crypto.randomUUID()}.png`},'general','image/png',100,'public') RETURNING id`));
    assert.equal(validPublicUpload.rowCount,1,'ordinary supported public image upload remains compatible with the owner-bound insert policy');
    const validPrivateRequestUpload=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerB},tx=>tx.execute(sql`
      INSERT INTO public.stored_files(owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES (${docOwnerB},'attachments',${`requests/${crypto.randomUUID()}.pdf`},'requests','application/pdf',100,'private') RETURNING id`));
    assert.equal(validPrivateRequestUpload.rowCount,1,'private request attachment registration remains compatible with the owner-bound insert policy');
    await runtime.query('BEGIN');
    await runtime.query("SELECT set_config('karixo.rls_identity',$1,true)",[`forged|${Math.floor(Date.now()/1000)}|${crypto.randomUUID()}|1|${'0'.repeat(64)}`]);
    assert.equal((await runtime.query('SELECT id FROM public.verification_documents')).rowCount,0,
      'a forged identity GUC does not grant access to verification documents');
    await runtime.query('ROLLBACK');
    const ownerDocs=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`SELECT id,file_url FROM public.verification_documents ORDER BY id`));
    assert.deepEqual(ownerDocs.rows,[{id:docA,file_url:`/api/files/${fileA}`}],
      'specialist sees only their own verification file URL');
    const foreignDoc=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`SELECT id FROM public.verification_documents WHERE id=${docB}`));
    assert.equal(foreignDoc.rowCount,0,'cross-specialist document lookup is filtered at PostgreSQL');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      INSERT INTO public.verification_documents(specialist_id,document_type,file_url,status)
      VALUES (${`doc-profile-${docOwnerB}`},'national_card','/forged','pending')`)),
      error=>(error.cause?.code??error.code)==='42501','specialist cannot attach a document to another profile');
    const ownerReviewWrite=await withRlsUserTransaction(database,{kind:'user',subject:docOwnerA},tx=>tx.execute(sql`
      UPDATE public.verification_documents SET reviewed_by=${docOwnerA} WHERE id=${docA}`));
    assert.equal(ownerReviewWrite.rowCount,0,'specialist cannot write reviewer fields');
    const noReviewPermission=await withRlsUserTransaction(database,{kind:'user',subject:docSupport},tx=>tx.execute(sql`SELECT id FROM public.verification_documents`));
    assert.equal(noReviewPermission.rowCount,0,'support role without verification permission cannot inspect evidence');
    const moderatorDocs=await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`SELECT id FROM public.verification_documents ORDER BY id`));
    assert.deepEqual(moderatorDocs.rows.map(row=>row.id).sort(),[docA,docB].sort(),
      'moderator built-in admin.specialists.verify permission can review evidence');
    const moderatorUpdate=await withRlsUserTransaction(database,{kind:'user',subject:docModerator},tx=>tx.execute(sql`
      UPDATE public.verification_documents SET review_note='reviewed',reviewed_by=${docModerator},reviewed_at=clock_timestamp()
      WHERE id=${docB}`));
    assert.equal(moderatorUpdate.rowCount,1,'authorized reviewer can write only granted review columns');
    const publicCertCount=await runtime.query('SELECT public.karixo_profile_public_certificate_count($1) AS value',
      [`doc-profile-${docOwnerB}`]);
    assert.equal(Number(publicCertCount.rows[0].value),1,'public trust signal returns an aggregate only, without a file reference');
    process.env.DATABASE_URL = runtimeUrl;
    process.env.DATABASE_SSL = 'false';
    const { resolveSpecialistOnboardingComplete } = await import('../../src/app/api/_lib/auth-redirect.ts');
    assert.equal(await resolveSpecialistOnboardingComplete(docOwnerA),false,
      'login redirect reads the just-authenticated specialist’s verification data under the verified identity scope');
    assert.equal(await resolveSpecialistOnboardingComplete(docOwnerB),false,
      'login redirect on a second pooled identity cannot reuse the first specialist’s document visibility');

    await withRlsUserTransaction(database,{kind:'user',subject:authA},async tx=>{
      const changed=await tx.execute(sql`UPDATE public.client_profiles SET address='Updated owner A' WHERE user_id=${authB}`);
      assert.equal(changed.rowCount,0,'cross-user profile updates affect no rows');
      await assert.rejects(tx.execute(sql`UPDATE public.client_profiles SET national_code='0000000003' WHERE user_id=${authA}`),error=>/immutable through runtime SQL/i.test(error.cause?.message??error.message),
        'runtime cannot overwrite protected national identity fields');
    });
    const specA=`specialist-${authA}`,specB=`specialist-${authB}`;
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES ($1,'09990000031','specialist',true),($2,'09990000032','specialist',true)`,[specA,specB]);
    await admin.query(`INSERT INTO public.specialist_profiles(id,user_id,bio) VALUES ($1,$1,'Public specialist A'),($2,$2,'Public specialist B')`,[specA,specB]);
    await admin.query(`INSERT INTO public.specialist_private_profiles(specialist_id,national_code,birth_date,address,commission_rate,trust_factors)
      VALUES ($1,'0000000001','1990-01-01','Specialist A private address',10,'{"risk":1}'),
             ($2,'0000000002','1991-01-01','Specialist B private address',20,'{"risk":2}')`,[specA,specB]);
    const {rows:[specialistAcl]}=await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.specialist_profiles','SELECT') AS public_table_select,
      has_table_privilege('karixo_runtime','public.specialist_profiles','INSERT') AS public_insert,
      has_table_privilege('karixo_runtime','public.specialist_profiles','DELETE') AS public_delete,
      has_column_privilege('karixo_runtime','public.specialist_profiles','id','SELECT') AS public_id_select,
      has_column_privilege('karixo_runtime','public.specialist_profiles','bio','SELECT') AS public_bio_select,
      has_column_privilege('karixo_runtime','public.specialist_profiles','verification_status','UPDATE') AS can_write_identity_state,
      has_column_privilege('karixo_runtime','public.specialist_profiles','trust_score','UPDATE') AS can_write_trust_score,
      has_table_privilege('karixo_runtime','public.specialist_private_profiles','SELECT') AS private_table_select,
      has_column_privilege('karixo_runtime','public.specialist_private_profiles','address','SELECT') AS private_address_select,
      has_column_privilege('karixo_runtime','public.specialist_private_profiles','national_code','SELECT') AS private_national_select,
      has_column_privilege('karixo_runtime','public.specialist_private_profiles','commission_rate','SELECT') AS private_finance_select,
      has_function_privilege('karixo_runtime','public.karixo_profile_apply_identity_review(text,text,text,timestamptz,bigint,uuid,text)','EXECUTE') AS signed_review_exec,
      has_function_privilege('karixo_runtime','public.karixo_profile_create_specialist(text,bigint,uuid,text)','EXECUTE') AS signed_create_exec`);
    assert.deepEqual(specialistAcl,{public_table_select:false,public_insert:false,public_delete:false,public_id_select:true,public_bio_select:true,can_write_identity_state:false,
      can_write_trust_score:false,private_table_select:false,private_address_select:true,private_national_select:false,private_finance_select:false,signed_review_exec:true,signed_create_exec:true},
      'specialist privacy and server-managed profile writes are individually ACL scoped');
    const {rows:[specialistDefiners]}=await admin.query(`WITH ops AS (
      SELECT p.* FROM pg_catalog.pg_proc p WHERE p.oid=ANY(ARRAY[
        'public.karixo_profile_create_specialist(text,bigint,uuid,text)'::regprocedure,
        'public.karixo_profile_recompute_review_stats(text,bigint,uuid,text)'::regprocedure,
        'public.karixo_profile_store_completion(text,integer,bigint,uuid,text)'::regprocedure,
        'public.karixo_profile_apply_identity_review(text,text,text,timestamptz,bigint,uuid,text)'::regprocedure])
    ) SELECT count(*)::int AS operation_count,bool_and(prosecdef) AS all_definer,
      bool_and(coalesce(proconfig,'{}') @> ARRAY['search_path=pg_catalog, public, pg_temp']) AS fixed_search_path,
      bool_and(NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')) AS no_public_execute,
      bool_and(NOT has_function_privilege('authenticated',ops.oid,'EXECUTE')) AS no_authenticated_execute,
      bool_and(has_function_privilege('karixo_runtime',ops.oid,'EXECUTE')) AS runtime_only_via_grant FROM ops`);
    assert.deepEqual(specialistDefiners,{operation_count:4,all_definer:true,fixed_search_path:true,no_public_execute:true,no_authenticated_execute:true,runtime_only_via_grant:true},
      'profile SECURITY DEFINER operations are fixed-path, purpose-limited, and never PUBLIC/authenticated');
    await assert.rejects(runtime.query('SELECT national_code FROM public.specialist_private_profiles'),/permission denied/i);
    await assert.rejects(runtime.query(`INSERT INTO public.specialist_profiles(id,user_id) VALUES ('direct-profile-forbidden','${specA}')`),/permission denied/i,
      'Runtime profile provisioning is restricted to the signed create workflow');
    await withRlsUserTransaction(database,{kind:'user',subject:specA},async tx=>{
      const xid=(await tx.execute(sql`SELECT txid_current()::text AS xid`)).rows[0].xid;
      const nonce=crypto.randomUUID();
      const payload=`karixo.profile.identity.review.v1|${xid}|${nonce}|${specA}|approved|VERIFIED|`;
      const signature=signRlsDatabaseAction(payload);
      await assert.rejects(tx.execute(sql`SELECT public.karixo_profile_apply_identity_review(${specA},'approved','VERIFIED',NULL,${xid}::bigint,${nonce}::uuid,${signature})`),
        error=>/invalid specialist identity review proof/i.test(error.cause?.message??error.message),'specialist identity review is staff-only even with a valid signed operation');
    });
    const ownPrivate=await withRlsUserTransaction(database,{kind:'user',subject:specA},tx=>tx.execute(sql`SELECT specialist_id,address FROM public.specialist_private_profiles ORDER BY specialist_id`));
    assert.deepEqual(ownPrivate.rows,[{specialist_id:specA,address:'Specialist A private address'}],'specialist can read only its own private identity/contact row');
    const crossPrivate=await withRlsUserTransaction(database,{kind:'user',subject:specB},tx=>tx.execute(sql`SELECT specialist_id,address FROM public.specialist_private_profiles ORDER BY specialist_id`));
    assert.deepEqual(crossPrivate.rows,[{specialist_id:specB,address:'Specialist B private address'}],'specialist private rows are isolated by ownership policy');
    const staffPrivate=await withRlsUserTransaction(database,{kind:'user',subject:authStaff},tx=>tx.execute(sql`SELECT specialist_id,address FROM public.specialist_private_profiles ORDER BY specialist_id`));
    assert.equal(staffPrivate.rowCount,0,'staff identity alone does not bypass owner-only access to specialist private PII');
    const storeCompletion=async(subject,specialistId,score)=>withRlsUserTransaction(database,{kind:'user',subject},async tx=>{
      const xid=(await tx.execute(sql`SELECT txid_current()::text AS xid`)).rows[0].xid;
      const nonce=crypto.randomUUID();
      const signature=signRlsDatabaseAction(`karixo.profile.completion.store.v1|${xid}|${nonce}|${specialistId}|${score}`);
      const result=await tx.execute(sql`SELECT public.karixo_profile_store_completion(${specialistId},${score},${xid}::bigint,${nonce}::uuid,${signature}) AS stored`);
      return result.rows[0].stored;
    });
    const parallelProfileWrites=await Promise.all([storeCompletion(specA,specA,61),storeCompletion(specB,specB,62)]);
    assert.deepEqual(parallelProfileWrites,[true,true],'concurrent owner-bound profile operations commit independently without cross-row contamination');
    const parallelScores=(await admin.query('SELECT specialist_id,profile_completion_score FROM public.specialist_private_profiles WHERE specialist_id=ANY($1::text[]) ORDER BY specialist_id',[[specA,specB]])).rows;
    assert.deepEqual(parallelScores,[{specialist_id:specA,profile_completion_score:61},{specialist_id:specB,profile_completion_score:62}],
      'parallel signed operations persist scores only to their intended specialist rows');
    await withRlsUserTransaction(database,{kind:'user',subject:specA},async tx=>{
      const xid=(await tx.execute(sql`SELECT txid_current()::text AS xid`)).rows[0].xid;
      const nonce=crypto.randomUUID();
      const payload=`karixo.profile.completion.store.v1|${xid}|${nonce}|${specA}|51`;
      const sig=signRlsDatabaseAction(payload);
      const own=await tx.execute(sql`SELECT public.karixo_profile_store_completion(${specA},51,${xid}::bigint,${nonce}::uuid,${sig}) AS stored`);
      assert.equal(own.rows[0].stored,true,'the signed completion operation stores only for the transaction-bound owner');
      const otherPayload=`karixo.profile.completion.store.v1|${xid}|${nonce}|${specB}|52`;
      const otherSig=signRlsDatabaseAction(otherPayload);
      await tx.execute(sql`SAVEPOINT signed_cross_payload`);
      await assert.rejects(tx.execute(sql`SELECT public.karixo_profile_store_completion(${specB},52,${xid}::bigint,${nonce}::uuid,${otherSig}) AS stored`),
        error=>{ let current=error; while(current){ if(String(current.message).includes('invalid specialist completion signature')) return true; current=current.cause; } return false; },
        'a nonce cannot authorize a second payload or cross-specialist completion operation in the same xid');
      await tx.execute(sql`ROLLBACK TO SAVEPOINT signed_cross_payload`);
      const crossUpdate=await tx.execute(sql`UPDATE public.specialist_private_profiles SET address='stolen' WHERE specialist_id=${specB}`);
      assert.equal(crossUpdate.rowCount,0,'cross-specialist private updates affect no rows');
    });
    await withRlsUserTransaction(database,{kind:'user',subject:specA},async tx=>{
      await assert.rejects(tx.execute(sql`UPDATE public.specialist_private_profiles SET national_code='0000000003' WHERE specialist_id=${specA}`),
        error=>/immutable through runtime SQL/i.test(error.cause?.message??error.message),'runtime cannot overwrite specialist identity data');
    });
    const specialistPrivateAfter=(await admin.query('SELECT profile_completion_score,national_code,address FROM public.specialist_private_profiles WHERE specialist_id=$1',[specA])).rows[0];
    assert.deepEqual(specialistPrivateAfter,{profile_completion_score:51,national_code:'0000000001',address:'Specialist A private address'},
      'restricted updates preserve identity and contact data while persisting the authorized score');
    const staffClientProfiles=await withRlsUserTransaction(database,{kind:'user',subject:authStaff},tx=>tx.execute(sql`SELECT id FROM public.client_profiles ORDER BY id`));
    assert.equal(staffClientProfiles.rowCount,3,'active staff can read profile rows only under an authenticated staff identity scope');
    const {rows:[staleFnAcl]}=await admin.query(`SELECT has_function_privilege('karixo_runtime','public.karixo_auth_totp_snapshot(text)','EXECUTE') AS runtime_totp_snapshot,
      has_function_privilege('karixo_backend_api','public.karixo_auth_totp_snapshot(text)','EXECUTE') AS backend_totp_snapshot,
      has_function_privilege('karixo_runtime','public.karixo_auth_claim_recovery_code(text,text)','EXECUTE') AS runtime_old_recovery,
      has_function_privilege('karixo_backend_api','public.karixo_auth_claim_recovery_code(text,text)','EXECUTE') AS backend_old_recovery,
      has_function_privilege('karixo_runtime','public.karixo_rls_consume_signed_proof(bigint,uuid,text)','EXECUTE') AS runtime_nonce_helper,
      has_function_privilege('authenticated','public.karixo_rls_consume_signed_proof(bigint,uuid,text)','EXECUTE') AS authenticated_nonce_helper`);
    assert.deepEqual(staleFnAcl,{runtime_totp_snapshot:false,backend_totp_snapshot:false,runtime_old_recovery:false,backend_old_recovery:false,
      runtime_nonce_helper:false,authenticated_nonce_helper:false});
    await assert.rejects(runtime.query('SELECT password_hash FROM public.user_auth_credentials'),/permission denied/i);
    await assert.rejects(runtime.query('SELECT code_hash FROM public.otp_challenges'),/permission denied/i);
    await assert.rejects(runtime.query('SELECT code_hash FROM public.recovery_codes'),/permission denied/i);
    await assert.rejects(runtime.query('SELECT secret_encrypted FROM public.totp_secrets'),/permission denied/i);
    await assert.rejects(runtime.query("UPDATE public.user_auth_credentials SET password_hash='attacker' WHERE user_id=$1",[authStaff]),/permission denied/i);

    const lookup = await signedAuthQuery(runtime,
      (xid,nonce)=>`karixo.auth.staff.lookup.v1|${xid}|${nonce}|staff-auth-fixture`,
      (xid,nonce,sig)=>runtime.query('SELECT * FROM public.karixo_auth_staff_lookup($1,$2::bigint,$3::uuid,$4)',['staff-auth-fixture',xid,nonce,sig]));
    assert.equal(lookup.rows[0].user_id,authStaff,'signed staff lookup returns the exact username row');
    process.env.DATABASE_URL=runtimeUrl;
    process.env.DATABASE_SSL='disable';
    process.env.NODE_ENV='test';
    process.env.KARIXO_MANAGED_RUNTIME='true';
    process.env.DATABASE_RLS_CONTEXT_ENABLED='true';
    const { hashPassword } = await import('../../src/core/security/password.ts');
    const { authenticateStaff } = await import('../../src/services/auth/staff-auth-service.ts');
    const validPassword='Rls-Staff-Password-2026!';
    await admin.query('UPDATE public.user_auth_credentials SET password_hash=$2,failed_login_attempts=0,locked_until=NULL WHERE user_id=$1',[authStaff,await hashPassword(validPassword)]);
    const validStaff=await authenticateStaff({username:'staff-auth-fixture',password:validPassword});
    assert.equal(validStaff.ok,true,'application staff authentication verifies the correct password against isolated credentials');
    const invalidStaff=await authenticateStaff({username:'staff-auth-fixture',password:`${validPassword}x`});
    assert.equal(invalidStaff.ok,false,'application staff authentication rejects an incorrect password');
    assert.equal((await admin.query('SELECT failed_login_attempts FROM public.user_auth_credentials WHERE user_id=$1',[authStaff])).rows[0].failed_login_attempts,1,
      'failed app login increments the DB lockout counter once');
    const oldVerifier=(await admin.query('SELECT password_hash FROM public.user_auth_credentials WHERE user_id=$1',[authStaff])).rows[0].password_hash;
    const rotatedVerifier=await hashPassword('Rls-Staff-Rotated-2026!');
    const updatedAtMs=Date.now();
    await signedAuthQuery(runtime,
      (xid,nonce)=>`karixo.auth.staff.store.v1|${xid}|${nonce}|${authStaff}|${rotatedVerifier}|${updatedAtMs}`,
      (xid,nonce,sig)=>runtime.query('SELECT public.karixo_auth_staff_store_verifier($1,$2,$3::bigint,$4::bigint,$5::uuid,$6)',[authStaff,rotatedVerifier,updatedAtMs,xid,nonce,sig]));
    const staleLogin=await signedAuthQuery(runtime,
      (xid,nonce)=>`karixo.auth.staff.success.v1|${xid}|${nonce}|staff-auth-fixture|${oldVerifier}|`,
      (xid,nonce,sig)=>runtime.query('SELECT public.karixo_auth_staff_success($1,$2,NULL,$3::bigint,$4::uuid,$5) AS accepted',['staff-auth-fixture',oldVerifier,xid,nonce,sig]));
    assert.equal(staleLogin.rows[0].accepted,false,'a concurrent password change invalidates authentication with the old verifier');
    await assert.rejects(runtime.query('SELECT * FROM public.karixo_auth_staff_lookup($1,txid_current(),gen_random_uuid(),$2)',['staff-auth-fixture','0'.repeat(64)]),/invalid staff lookup signature/i);

    const otpWorkers = Array.from({length:6},()=>new pg.Client(runtimeUrl));
    await Promise.all(otpWorkers.map(client=>client.connect()));
    try {
      const issueOtp = async(client,phone,purpose,hash)=>signedAuthQuery(client,
        (xid,nonce)=>`karixo.auth.otp.issue.v1|${xid}|${nonce}|${phone}|${purpose}|${hash}`,
        (xid,nonce,sig)=>client.query('SELECT * FROM public.karixo_auth_otp_issue($1,$2,$3,$4::bigint,$5::uuid,$6)',[phone,hash,purpose,xid,nonce,sig]));
      const verifyOtp = async(client,phone,purpose,hash)=>signedAuthQuery(client,
        (xid,nonce)=>`karixo.auth.otp.verify.v1|${xid}|${nonce}|${phone}|${purpose}|${hash}`,
        (xid,nonce,sig)=>client.query('SELECT * FROM public.karixo_auth_otp_verify($1,$2,$3,$4::bigint,$5::uuid,$6)',[phone,hash,purpose,xid,nonce,sig]));
      const otpPhone='09990000021',otpGood=crypto.randomBytes(32).toString('hex'),otpBad=crypto.randomBytes(32).toString('hex');
      await issueOtp(otpWorkers[0],otpPhone,'login',otpGood);
      const replay = await Promise.all([0,1].map(i=>verifyOtp(otpWorkers[i],otpPhone,'login',otpGood)));
      assert.deepEqual(replay.map(r=>r.rows[0].valid).sort(),[false,true],'a valid OTP is consumed once across concurrent attempts');
      assert.equal((await verifyOtp(otpWorkers[2],otpPhone,'login',otpGood)).rows[0].valid,false,'consumed OTP cannot replay');
      const expiryPhone='09990000022';
      const expired=await issueOtp(otpWorkers[0],expiryPhone,'register',otpGood);
      await admin.query("UPDATE public.otp_challenges SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired.rows[0].id]);
      assert.equal((await verifyOtp(otpWorkers[1],expiryPhone,'register',otpGood)).rows[0].reason,'expired','expired OTP never verifies');
      const brutePhone='09990000023';
      await issueOtp(otpWorkers[0],brutePhone,'login',otpGood);
      const attempts=await Promise.all(otpWorkers.map(client=>verifyOtp(client,brutePhone,'login',otpBad)));
      assert.ok(attempts.every(r=>r.rows[0].valid===false) && attempts.some(r=>r.rows[0].reason==='locked'),'parallel wrong attempts serialize and trigger a durable attempt lock');
      assert.equal((await verifyOtp(otpWorkers[0],brutePhone,'login',otpGood)).rows[0].valid,false,'attempt lock blocks a later correct guess');
    } finally { await Promise.all(otpWorkers.map(client=>client.end())); }

    const recoveryWorkers=Array.from({length:2},()=>new pg.Client(runtimeUrl));
    await Promise.all(recoveryWorkers.map(client=>client.connect()));
    try {
      const claimRecovery=async(client)=>signedAuthQuery(client,
        (xid,nonce)=>`karixo.auth.recovery.claim.v1|${xid}|${nonce}|${authA}|${recoveryHashA}`,
        (xid,nonce,sig)=>client.query('SELECT public.karixo_auth_claim_recovery_code($1,$2,$3::bigint,$4::uuid,$5) AS claimed',[authA,recoveryHashA,xid,nonce,sig]));
      const claims=await Promise.all(recoveryWorkers.map(claimRecovery));
      assert.deepEqual(claims.map(r=>r.rows[0].claimed).sort(),[false,true],'parallel recovery claims consume one code exactly once');
      assert.equal((await claimRecovery(recoveryWorkers[0])).rows[0].claimed,false,'recovery token reuse is rejected');
    } finally { await Promise.all(recoveryWorkers.map(client=>client.end())); }

    const totpState=await signedAuthQuery(runtime,
      (xid,nonce)=>`karixo.auth.totp.state.v1|${xid}|${nonce}|${authStaff}`,
      (xid,nonce,sig)=>runtime.query('SELECT * FROM public.karixo_auth_totp_state($1,$2::bigint,$3::uuid,$4)',[authStaff,xid,nonce,sig]));
    assert.equal(totpState.rows[0].secret_encrypted,staffCipher,'bounded signed TOTP lookup returns encrypted own-attempt material');
    const totpNonce=crypto.randomUUID();
    const claimTotp=async()=>signedAuthQuery(runtime,
      (xid,nonce)=>`karixo.auth.totp.claim.v1|${xid}|${nonce}|${authStaff}|999999|false`,
      (xid,nonce,sig)=>runtime.query('SELECT public.karixo_auth_totp_claim($1,999999,false,$2::bigint,$3::uuid,$4) AS claimed',[authStaff,xid,nonce,sig]));
    assert.equal((await claimTotp()).rows[0].claimed,true,'first TOTP step claim succeeds');
    assert.equal((await claimTotp()).rows[0].claimed,false,'TOTP counter replay fails');

    // Credential lockouts use row-locked atomic state; raw or unsigned updates
    // are not possible, and parallel failure storms cannot clear an active lock.
    const failureWorkers=Array.from({length:6},()=>new pg.Client(runtimeUrl));
    await Promise.all(failureWorkers.map(client=>client.connect()));
    try {
      const failLogin=client=>signedAuthQuery(client,
        (xid,nonce)=>`karixo.auth.staff.failure.v1|${xid}|${nonce}|staff-auth-fixture`,
        (xid,nonce,sig)=>client.query('SELECT public.karixo_auth_staff_failure($1,$2::bigint,$3::uuid,$4)',['staff-auth-fixture',xid,nonce,sig]));
      await Promise.all(failureWorkers.map(failLogin));
      const locked=await admin.query('SELECT failed_login_attempts,locked_until>clock_timestamp() AS locked FROM public.user_auth_credentials WHERE user_id=$1',[authStaff]);
      assert.equal(locked.rows[0].locked,true,'concurrent failed attempts produce a durable lockout');
      assert.equal(locked.rows[0].failed_login_attempts,0,'threshold reset is deterministic while lockout remains active');
    } finally { await Promise.all(failureWorkers.map(client=>client.end())); }
    await assert.rejects(runtime.query('SELECT public.karixo_auth_staff_failure($1,txid_current(),gen_random_uuid(),$2)',['staff-auth-fixture','0'.repeat(64)]),/invalid staff failure signature/i);
    await assert.rejects(runtime.query('SELECT public.karixo_auth_otp_cleanup(1001)'),error=>error.code==='22023','OTP cleanup is batch bounded');
    await assert.rejects(runtime.query('SELECT public.karixo_auth_recovery_cleanup(1001)'),error=>error.code==='22023','recovery cleanup is batch bounded');
    // Keep these synthetic users until the session-isolation checks below finish.

    // Pre-session create/rotate/revoke functions are signed to the active xid;
    // raw runtime SQL cannot insert sessions or read bearer-token hashes.
    const { rows: [sessionAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.sessions','INSERT') AS direct_insert,
      has_table_privilege('karixo_runtime','public.sessions','DELETE') AS direct_delete,
      has_column_privilege('karixo_runtime','public.sessions','token_hash','SELECT') AS token_hash_read,
      has_column_privilege('karixo_runtime','public.sessions','token_hash','UPDATE') AS token_hash_update`);
    assert.deepEqual(sessionAcl,{direct_insert:false,direct_delete:false,token_hash_read:false,token_hash_update:false});
    const signedCall = async (statement, payloadFactory) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const xid = (await client.query('SELECT txid_current()::text AS xid')).rows[0].xid;
        const nonce = crypto.randomUUID();
        const payload = payloadFactory(xid,nonce);
        const signature = signatureFor(payload);
        const [query,values] = statement(xid,nonce,signature);
        const result = await client.query(query,values);
        await client.query('COMMIT');
        return result;
      } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
      finally { client.release(); }
    };
    const signatureFor = payload => crypto.createHmac('sha256',secret).update(payload,'utf8').digest('hex');
    const createSessionProof = async (id,owner,tokenHash,forged=false) => {
      const expiresMs=Date.now()+60*60*1000;
      const payloadFactory=(xid,nonce)=>`karixo.auth.session.create.v1|${xid}|${nonce}|${id}|${owner}|${tokenHash}|${expiresMs}`;
      return signedCall((xid,nonce,sig)=>[
        'SELECT public.karixo_auth_create_session($1,$2,$3,$4,$5,$6,$7::bigint,$8::uuid,$9)',
        [id,owner,tokenHash,expiresMs,null,'integration-test',xid,nonce,forged?crypto.randomBytes(32).toString('hex'):sig],
      ],payloadFactory);
    };
    const firstHash=crypto.randomBytes(32).toString('hex');
    await createSessionProof('account-session-a',authA,firstHash);
    await assert.rejects(createSessionProof('account-session-forged',authA,crypto.randomBytes(32).toString('hex'),true),
      error=>error.code==='42501','an unsigned caller cannot mint a session');
    await assert.rejects(runtime.query('INSERT INTO public.sessions(id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+interval \'1 hour\')',
      ['account-session-direct',authA,crypto.randomBytes(32).toString('hex')]),
      error=>error.code==='42501','runtime has no direct session insert privilege');
    const ownSessionRows=await withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>
      tx.execute(sql`SELECT id FROM public.sessions WHERE id='account-session-a'`));
    const foreignSessionRows=await withRlsUserTransaction(database,{kind:'user',subject:authB},tx=>
      tx.execute(sql`SELECT id FROM public.sessions WHERE id='account-session-a'`));
    assert.equal(ownSessionRows.rowCount,1,'a user can read its own session metadata');
    assert.equal(foreignSessionRows.rowCount,0,'another account cannot discover that session');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:authA},tx=>
      tx.execute(sql`SELECT token_hash FROM public.sessions WHERE id='account-session-a'`)),
      error=>error.cause?.code==='42501','even the owner cannot directly read a bearer-token hash');

    const rotateProof=async (id,newHash)=>{
      const expiresMs=Date.now()+60*60*1000;
      const payloadFactory=(xid,nonce)=>`karixo.auth.session.rotate.v1|${xid}|${nonce}|${firstHash}|${id}|${newHash}|${expiresMs}`;
      return signedCall((xid,nonce,sig)=>[
        'SELECT public.karixo_auth_rotate_session($1,$2,$3,$4,$5,$6,$7::bigint,$8::uuid,$9) AS rotated',
        [firstHash,id,newHash,expiresMs,null,'rotation-test',xid,nonce,sig],
      ],payloadFactory);
    };
    const rotations=await Promise.all([
      rotateProof('account-session-rotated-a',crypto.randomBytes(32).toString('hex')),
      rotateProof('account-session-rotated-b',crypto.randomBytes(32).toString('hex')),
    ]);
    assert.deepEqual(rotations.map(result=>result.rows[0].rotated).sort(),[false,true],
      'concurrent rotation consumes a source token exactly once');
    assert.equal((await runtime.query('SELECT public.karixo_auth_revoke_session($1) AS revoked',[firstHash])).rows[0].revoked,false,
      'a rotated bearer token cannot be replayed for revocation of a live session');
    const createdByOwner=await admin.query('SELECT count(*)::int AS n FROM public.sessions WHERE user_id=$1',[authA]);
    assert.equal(createdByOwner.rows[0].n,2,'the authenticated source and single winning successor are retained');
    await admin.query('DELETE FROM public.direct_upload_intents WHERE owner_user_id=ANY($1::text[])',[authFixtures]);
    await admin.query('DELETE FROM public.users WHERE id=ANY($1::text[])',[authFixtures]);

    // Rehearse the separate enrolled-Web capability group contract. The group
    // must receive the same signed-identity policies, never a USING (true) bypass.
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='karixo_backend_api') THEN
        CREATE ROLE karixo_backend_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
    END $$`);
    await admin.query("GRANT karixo_backend_api TO karixo_runtime");
    await admin.query(readFileSync('deploy/runflare/server-rls.sql', 'utf8'));
    const { rows: broadChatPolicies } = await admin.query(`SELECT tablename,policyname FROM pg_policies
      WHERE schemaname='public' AND tablename IN ('conversations','messages','chat_security_logs',
        'chat_participant_state','chat_hidden_messages','chat_presence_leases','chat_upload_reservations',
        'notifications','staff_notifications')
        AND roles && ARRAY['karixo_runtime','karixo_backend_api']::name[]
        AND (coalesce(qual,'')='true' OR coalesce(with_check,'')='true')`);
    assert.deepEqual(broadChatPolicies, []);
    const { rows: [messageColumnAcl] } = await admin.query(`SELECT
      has_column_privilege('karixo_runtime','public.messages','is_read','INSERT') AS runtime_insert_read_state,
      has_column_privilege('karixo_runtime','public.messages','is_read','UPDATE') AS runtime_update_read_state,
      has_column_privilege('karixo_backend_api','public.messages','is_read','INSERT') AS backend_insert_read_state,
      has_column_privilege('karixo_backend_api','public.messages','is_read','UPDATE') AS backend_update_read_state`);
    assert.deepEqual(messageColumnAcl, { runtime_insert_read_state: true, runtime_update_read_state: true,
      backend_insert_read_state: true, backend_update_read_state: true });
    const { rows: [backendNotificationAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_backend_api','public.notifications','SELECT') AS can_read,
      has_table_privilege('karixo_backend_api','public.notifications','INSERT') AS can_insert,
      has_table_privilege('karixo_backend_api','public.notifications','DELETE') AS can_delete,
      has_column_privilege('karixo_backend_api','public.notifications','title','UPDATE') AS can_edit_title,
      has_function_privilege('karixo_backend_api','public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text)','EXECUTE') AS can_create`);
    assert.deepEqual(backendNotificationAcl, { can_read: true, can_insert: false, can_delete: false,
      can_edit_title: false, can_create: true });
    const { rows: [auditAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.financial_audit_logs','SELECT') AS runtime_read,
      has_table_privilege('karixo_runtime','public.financial_audit_logs','INSERT') AS runtime_insert,
      has_table_privilege('karixo_runtime','public.financial_audit_logs','UPDATE') AS runtime_update,
      has_table_privilege('karixo_runtime','public.financial_audit_logs','DELETE') AS runtime_delete,
      has_function_privilege('karixo_runtime','public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text)','EXECUTE') AS runtime_append,
      has_function_privilege('karixo_backend_api','public.karixo_rls_append_financial_audit(uuid,text,text,text,text,text,jsonb,jsonb,integer,text,text,jsonb,uuid,bigint,text)','EXECUTE') AS backend_append`);
    assert.deepEqual(auditAcl, { runtime_read: false, runtime_insert: false, runtime_update: false,
      runtime_delete: false, runtime_append: true, backend_append: true });
    await admin.query('GRANT SELECT(id,request_id) ON public.payments TO karixo_worker');
    const { rows: [paymentAcl] } = await admin.query(`SELECT
      has_table_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.payments','DELETE') AS can_delete_payment,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.payments','amount','UPDATE') AS can_edit_amount,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.payments','status','UPDATE') AS can_transition_status,
      has_table_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.transactions','DELETE') AS can_delete_transaction,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.transactions','amount','UPDATE') AS can_edit_transaction_amount,
      has_table_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_runtime'),'public.payment_attempts','INSERT') AS can_forge_attempt,
      has_table_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_backend_api'),'public.payments','DELETE') AS backend_can_delete,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_backend_api'),'public.payments','amount','UPDATE') AS backend_can_edit_amount,
      has_function_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_backend_api'),
        'public.karixo_rls_authorize_payment_mutation(text,text,bigint,uuid,text)','EXECUTE') AS backend_can_authorize,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_worker'),'public.payments','id','SELECT') AS worker_can_read_id,
      has_column_privilege((SELECT oid FROM pg_roles WHERE rolname='karixo_worker'),'public.payments','amount','SELECT') AS worker_can_read_amount`);
    assert.deepEqual(paymentAcl, { can_delete_payment: false, can_edit_amount: false,
      can_transition_status: true, can_delete_transaction: false, can_edit_transaction_amount: false,
      can_forge_attempt: false, backend_can_delete: false, backend_can_edit_amount: false,
      backend_can_authorize: true, worker_can_read_id: true, worker_can_read_amount: false });
    const { rows: [settlementAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.settlements','SELECT') AS runtime_read,
      has_table_privilege('karixo_runtime','public.settlements','INSERT') AS runtime_insert,
      has_table_privilege('karixo_runtime','public.settlements','DELETE') AS runtime_delete,
      has_column_privilege('karixo_runtime','public.settlements','amount','UPDATE') AS runtime_edit_amount,
      has_column_privilege('karixo_runtime','public.settlements','bank_info','UPDATE') AS runtime_edit_destination,
      has_column_privilege('karixo_runtime','public.settlements','status','UPDATE') AS runtime_change_status,
      has_column_privilege('karixo_backend_api','public.settlements','amount','UPDATE') AS backend_edit_amount,
      has_column_privilege('karixo_backend_api','public.settlements','status','UPDATE') AS backend_change_status`);
    assert.deepEqual(settlementAcl,{runtime_read:true,runtime_insert:true,runtime_delete:false,runtime_edit_amount:false,
      runtime_edit_destination:false,runtime_change_status:true,backend_edit_amount:false,backend_change_status:true});
    const { rows: [escrowRefundAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.escrows','DELETE') AS runtime_escrow_delete,
      has_column_privilege('karixo_runtime','public.escrows','amount','UPDATE') AS runtime_escrow_amount_update,
      has_column_privilege('karixo_runtime','public.escrows','status','UPDATE') AS runtime_escrow_status_update,
      has_table_privilege('karixo_runtime','public.refunds','DELETE') AS runtime_refund_delete,
      has_column_privilege('karixo_runtime','public.refunds','amount','UPDATE') AS runtime_refund_amount_update,
      has_column_privilege('karixo_runtime','public.refunds','status','UPDATE') AS runtime_refund_status_update,
      has_table_privilege('karixo_backend_api','public.escrows','DELETE') AS backend_escrow_delete,
      has_table_privilege('karixo_backend_api','public.refunds','DELETE') AS backend_refund_delete`);
    assert.deepEqual(escrowRefundAcl, { runtime_escrow_delete:false, runtime_escrow_amount_update:false,
      runtime_escrow_status_update:true, runtime_refund_delete:false, runtime_refund_amount_update:false,
      runtime_refund_status_update:true, backend_escrow_delete:false, backend_refund_delete:false });
    const { rows: [runtimeTrust] } = await admin.query(`SELECT r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb,r.rolinherit,
      pg_has_role(r.oid,'karixo_backend_api','MEMBER') AS may_set_backend_group,
      pg_has_role(r.oid,'karixo_worker','MEMBER') AS may_set_worker_role,
      pg_has_role(r.oid,'karixo_migrator','MEMBER') AS may_set_table_owner,
      pg_has_role(r.oid,'karixo_qa','MEMBER') AS may_set_superuser,
      EXISTS (SELECT 1 FROM pg_roles x WHERE (x.rolsuper OR x.rolbypassrls) AND pg_has_role(r.oid,x.oid,'MEMBER')) AS inherits_privileged_role,
      EXISTS (SELECT 1 FROM pg_class c WHERE c.oid IN ('public.payments'::regclass,'public.transactions'::regclass,
        'public.payment_attempts'::regclass,'public.escrows'::regclass,'public.refunds'::regclass,'public.settlements'::regclass) AND c.relowner=r.oid) AS owns_financial_table,
      (SELECT owner.rolname FROM pg_class c JOIN pg_roles owner ON owner.oid=c.relowner
        WHERE c.oid='public.escrows'::regclass) AS escrow_table_owner
      FROM pg_roles r WHERE r.rolname='karixo_runtime'`);
    assert.deepEqual(runtimeTrust, { rolsuper:false,rolbypassrls:false,rolcreaterole:false,rolcreatedb:false,rolinherit:false,
      may_set_backend_group:true,may_set_worker_role:false,may_set_table_owner:false,may_set_superuser:false,inherits_privileged_role:false,
      owns_financial_table:false,escrow_table_owner:'karixo_migrator' },
      'Runtime has no administrative attributes, financial ownership, or membership path to the trusted owner');
    await assert.rejects(runtime.query('SET ROLE karixo_worker'), error=>error.code==='42501',
      'Runtime cannot SET ROLE into the intentionally cross-request, minimal worker reader');
    await assert.rejects(runtime.query('SET ROLE karixo_migrator'), error=>error.code==='42501',
      'Runtime cannot SET ROLE to the escrow/payment table owner');
    await assert.rejects(runtime.query('SET ROLE karixo_qa'), error=>error.code==='42501',
      'Runtime cannot SET ROLE to the superuser');
    await assert.rejects(runtime.query('SET SESSION AUTHORIZATION karixo_migrator'), error=>error.code==='42501',
      'Runtime cannot change session_user to impersonate the trusted table owner');
    await assert.rejects(runtime.query('ALTER ROLE karixo_runtime SUPERUSER'), error=>error.code==='42501',
      'Runtime cannot grant itself SUPERUSER');
    await assert.rejects(runtime.query('ALTER TABLE public.payments OWNER TO karixo_runtime'), error=>error.code==='42501',
      'Runtime cannot acquire financial table ownership');

    // Build two accepted-payment fixtures and prove user-, staff- and callback-lane boundaries.
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES
      ('rls-pay-a','09990000801','client',true),('rls-pay-b','09990000802','client',true),
      ('rls-pay-s','09990000803','specialist',true),('rls-pay-finance','09990000804','financial_manager',true),
      ('rls-pay-finance2','09990000805','financial_manager',true)`);
    await admin.query(`INSERT INTO public.client_profiles(id,user_id) VALUES ('rls-pay-client-a','rls-pay-a'),('rls-pay-client-b','rls-pay-b');
      INSERT INTO public.specialist_profiles(id,user_id) VALUES ('rls-pay-specialist','rls-pay-s');
      INSERT INTO public.specialist_bank_cards(id,specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status)
        VALUES ('00000000-0000-4000-8000-000000000123','rls-pay-specialist','Fixture bank','Fixture Specialist','0000********0000',
          'rls-pay-settlement-card','IR000000000000000000000000','approved');
      INSERT INTO public.categories(id,name,slug) VALUES ('rls-pay-category','RLS payment fixture','rls-pay-category');
      INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,selected_offer_id)
        VALUES ('rls-pay-request-a','rls-pay-client-a','rls-pay-a','rls-pay-category','Fixture','Fixture','rls-pay-offer-a'),
               ('rls-pay-request-b','rls-pay-client-b','rls-pay-b','rls-pay-category','Fixture','Fixture','rls-pay-offer-b');
      INSERT INTO public.offers(id,request_id,specialist_id,user_id,price,status)
        VALUES ('rls-pay-offer-a','rls-pay-request-a','rls-pay-specialist','rls-pay-s',100,'accepted'),
               ('rls-pay-offer-b','rls-pay-request-b','rls-pay-specialist','rls-pay-s',100,'accepted')`);
    await admin.query("UPDATE public.requests SET selected_specialist_id='rls-pay-specialist' WHERE id IN ('rls-pay-request-a','rls-pay-request-b')");
    const { authorizePaymentMutation } = await import('../../src/services/finance/payment-mutation.ts');
    const reserve = (owner, suffix) => withRlsUserTransaction(database, { kind:'user', subject:owner }, tx => tx.execute(sql`
      INSERT INTO public.payments(id,request_id,user_id,amount,commission_amount,settlement_amount,status,
        currency,amount_minor,idempotency_key,provider,customer_fee_amount,specialist_fee_amount,platform_fee_amount)
      VALUES (${`rls-pay-${suffix}`},${`rls-pay-request-${suffix}`},${owner},100,10,90,'payment_pending',
        'TOMAN',100,${`rls-pay-key-${suffix}`},'mock',0,10,10)`));
    await reserve('rls-pay-a','a');
    const reserveB = (suffix) => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.payments(id,request_id,user_id,amount,commission_amount,settlement_amount,status,
        currency,amount_minor,idempotency_key,provider,customer_fee_amount,specialist_fee_amount,platform_fee_amount)
      VALUES (${`rls-pay-b-${suffix}`},'rls-pay-request-b','rls-pay-b',100,10,90,'payment_pending',
        'TOMAN',100,${`rls-pay-key-b-${suffix}`},'mock',0,10,10) RETURNING id`));
    const reservationRace = await Promise.allSettled([reserveB('one'),reserveB('two')]);
    assert.equal(reservationRace.filter(result=>result.status==='fulfilled').length,1,
      'parallel payment reservations for one request are serialized by a database unique index');
    const rejectedReservation = reservationRace.find(result=>result.status==='rejected');
    assert.equal(rejectedReservation.reason.cause?.code,'23505','the loser is refused by the unique open-reservation constraint');
    const paymentBId = reservationRace.find(result=>result.status==='fulfilled').value.rows[0].id;
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL ROLE karixo_worker');
      assert.equal((await admin.query('SELECT id,request_id FROM public.payments')).rowCount,2,
        'isolated expiry worker can inspect only opaque payment/request links');
      await admin.query('SAVEPOINT worker_amount');
      await assert.rejects(admin.query('SELECT amount FROM public.payments'), error => error.code==='42501',
        'worker cannot read financial values');
      await admin.query('ROLLBACK TO SAVEPOINT worker_amount');
    } finally { await admin.query('ROLLBACK'); }
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      INSERT INTO public.payments(id,request_id,user_id,amount,status,currency,amount_minor,idempotency_key,provider)
      VALUES ('rls-pay-forged','rls-pay-request-a','rls-pay-a',100.01,'payment_pending','IRR',100,'rls-pay-forged-key','mock')`)),
      error => (error.cause?.code ?? error.code) === '42501',
      'payment reservation cannot mismatch amount and currency');
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      await authorizePaymentMutation(tx,paymentBId,'provider_outcome','rls-pay-b');
      await tx.execute(sql`UPDATE public.payments SET status='failed',updated_at=now() WHERE id=${paymentBId}`);
    });
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      await authorizePaymentMutation(tx,paymentBId,'capture','rls-pay-b');
      await tx.execute(sql`UPDATE public.payments SET status='paid',paid_at=now() WHERE id=${paymentBId}`);
    }), error => (error.cause?.message ?? error.message).includes('invalid payment state transition'),
      'failed provider outcome cannot later be captured');
    const ownRows = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      SELECT id FROM public.payments WHERE id = ANY(ARRAY['rls-pay-a',${paymentBId}]::text[]) ORDER BY id`));
    assert.deepEqual(ownRows.rows.map(row => row.id), ['rls-pay-a'], 'payment reads are isolated by user');
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, async tx => {
      await tx.execute(sql`SET LOCAL ROLE karixo_backend_api`);
      const backendRows = await tx.execute(sql`SELECT id FROM public.payments WHERE id IN ('rls-pay-a',${paymentBId}) ORDER BY id`);
      assert.deepEqual(backendRows.rows.map(row=>row.id),['rls-pay-a'],
        'the allowed backend group role switch preserves signed ownership RLS');
      await tx.execute(sql`SAVEPOINT row_security_off_probe`);
      await tx.execute(sql`SET LOCAL row_security=off`);
      await assert.rejects(tx.execute(sql`SELECT id FROM public.payments`),
        error => error.cause?.code==='42501',
        'row_security=off refuses a query that would otherwise bypass payment RLS');
      await tx.execute(sql`ROLLBACK TO SAVEPOINT row_security_off_probe`);
    });
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      const stolen = await tx.execute(sql`UPDATE public.payments SET status='failed' WHERE id='rls-pay-a'`);
      assert.equal(stolen.rowCount, 0, 'foreign payment cannot be modified');
      await assert.rejects(tx.execute(sql`UPDATE public.payments SET status='paid' WHERE id=${paymentBId}`),
        error => (error.cause?.code ?? error.code) === '42501',
        'owner cannot forge a successful payment transition');
    });
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, async tx => {
      await authorizePaymentMutation(tx,'rls-pay-a','provider_outcome','rls-pay-a');
      await tx.execute(sql`UPDATE public.payments SET status='created',gateway_ref='rls-ref-a',gateway_url='https://gateway.invalid/pay',updated_at=now() WHERE id='rls-pay-a'`);
    });
    const capture = () => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, async tx => {
      await authorizePaymentMutation(tx,'rls-pay-a','capture','rls-pay-a');
      await tx.execute(sql`UPDATE public.payments SET status='paid',paid_at=now(),updated_at=now() WHERE id='rls-pay-a'`);
      const created = await tx.execute(sql`INSERT INTO public.transactions(user_id,request_id,payment_id,amount,commission_amount,settlement_amount,
        type,method,status,gateway_ref,paid_at)
        VALUES ('rls-pay-a','rls-pay-request-a','rls-pay-a',100,10,90,'payment','online_gateway','paid','rls-ref-a',now()) RETURNING id`);
      await tx.execute(sql`SELECT public.karixo_ledger_capture_payment('rls-pay-a',${created.rows[0].id}::uuid)`);
      return { rows: [created.rows[0]] };
    });
    const concurrentCaptures = await Promise.allSettled([capture(),capture()]);
    assert.equal(concurrentCaptures.filter(result => result.status==='fulfilled').length,1,
      `concurrent duplicate captures cannot produce a second state transition: ${concurrentCaptures.map(result => result.status==='rejected' ? (result.reason.cause?.message ?? result.reason.message) : 'fulfilled').join(' | ')}`);
    const paidTxn = concurrentCaptures.find(result=>result.status==='fulfilled').value;

    // Escrow and refund tables have their own owner scope and database-enforced
    // financial lifecycle; exercise the real PostgreSQL policies and triggers.
    const escrowRows = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, async tx => {
      await tx.execute(sql`
        INSERT INTO public.escrows(transaction_id,request_id,client_id,specialist_id,amount,commission_rate,
          commission_amount,settlement_amount,status)
        VALUES (${paidTxn.rows[0].id},'rls-pay-request-a','rls-pay-client-a','rls-pay-specialist',100,10,10,90,'held_in_escrow')`);
      return tx.execute(sql`SELECT id FROM public.escrows WHERE request_id='rls-pay-request-a'`);
    });
    const escrowId = escrowRows.rows[0].id;
    const ownerEscrow = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      SELECT id FROM public.escrows WHERE id=${escrowId}`));
    const outsiderEscrow = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      SELECT id FROM public.escrows WHERE id=${escrowId}`));
    const specialistEscrow = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      SELECT id FROM public.escrows WHERE id=${escrowId}`));
    assert.equal(ownerEscrow.rowCount,1,'escrow is visible to its client');
    assert.equal(outsiderEscrow.rowCount,0,'another client cannot discover escrow records');
    assert.equal(specialistEscrow.rowCount,1,'assigned specialist may read escrow records');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.escrows(transaction_id,request_id,client_id,specialist_id,amount,commission_rate,
        commission_amount,settlement_amount,status)
      VALUES (${paidTxn.rows[0].id},'rls-pay-request-a','rls-pay-client-a','rls-pay-specialist',100,10,10,90,'settled')`)),
      error => (error.cause?.code ?? error.code)==='42501', 'unrelated client cannot forge or create an escrow');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      UPDATE public.escrows SET amount=1 WHERE id=${escrowId}`)),
      error => error.cause?.code==='42501', 'runtime ACL forbids editing escrow amount');
    const completeEscrow = () => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      UPDATE public.escrows SET status='service_completed',updated_at=now() WHERE id=${escrowId}`));
    assert.equal((await completeEscrow()).rowCount,1,'assigned specialist can record service completion');
    const requestRelease = () => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      UPDATE public.escrows SET status='release_requested',release_requested_at=now(),updated_at=now()
      WHERE id=${escrowId}`));
    const releaseRace = await Promise.allSettled([requestRelease(),requestRelease()]);
    assert.equal(releaseRace.filter(result=>result.status==='fulfilled').length,1,
      'concurrent release requests cannot replay an escrow transition');
    const escrowSettlement = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, async tx => {
      await tx.execute(sql`UPDATE public.escrows SET status='settled',released_at=now(),updated_at=now() WHERE id=${escrowId}`);
      const created = await tx.execute(sql`INSERT INTO public.transactions(user_id,request_id,payment_id,amount,commission_amount,settlement_amount,type,method,status,settled_at)
        VALUES ('rls-pay-s','rls-pay-request-a','rls-pay-a',90,10,90,'settlement','manual_settlement','settled',now()) RETURNING id`);
      await tx.execute(sql`SELECT public.karixo_ledger_release_escrow(${escrowId}::uuid,${created.rows[0].id}::uuid)`).catch(error => {
        throw new Error(`release failure ${error.cause?.code ?? error.code}: ${error.cause?.message ?? error.message}`);
      });
      return created.rows[0];
    });
    assert.ok(escrowSettlement.id,'a real completed escrow atomically releases its specialist payable');
    const repeatedRelease = () => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx =>
      tx.execute(sql`SELECT public.karixo_ledger_release_escrow(${escrowId}::uuid,${escrowSettlement.id}::uuid) AS ok`));
    const duplicateReleaseRace = await Promise.all([repeatedRelease(),repeatedRelease()]);
    assert.deepEqual(duplicateReleaseRace.map(result=>result.rows[0].ok),[false,false],
      'concurrent retries after a settled release are idempotent no-ops');
    const { rows: [releaseLedger] } = await admin.query(`SELECT
      count(*) FILTER (WHERE entry_type='settlement_completed')::int AS transfers,
      count(*) FILTER (WHERE entry_type='settlement_completed' AND account='specialist_payable_pending' AND direction='debit')::int AS pending_debits,
      count(*) FILTER (WHERE entry_type='settlement_completed' AND account='specialist_payable_settled' AND direction='credit')::int AS settled_credits,
      (SELECT available_balance::int FROM public.wallets WHERE user_id='rls-pay-s') AS available,
      (SELECT locked_balance::int FROM public.wallets WHERE user_id='rls-pay-s') AS pending,
      (SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount_minor ELSE -amount_minor END),0)::int FROM public.ledger_entries
        WHERE actor_id='rls-pay-s' AND account='specialist_payable_settled' AND status='posted') AS ledger_available,
      (SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount_minor ELSE -amount_minor END),0)::int FROM public.ledger_entries
        WHERE actor_id='rls-pay-s' AND account='specialist_payable_pending' AND status='posted') AS ledger_pending
      FROM public.ledger_entries WHERE transaction_id=$1 AND entry_type='settlement_completed'`,[escrowSettlement.id]);
    assert.deepEqual(releaseLedger,{transfers:2,pending_debits:1,settled_credits:1,available:90,pending:0,
      ledger_available:90,ledger_pending:0},'unique transfer pair and wallet cache remain exactly ledger-consistent after duplicate races');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      INSERT INTO public.transactions(user_id,request_id,amount,commission_amount,settlement_amount,type,method,status,settled_at)
      VALUES ('rls-pay-s','rls-pay-request-a',90,10,90,'settlement','manual_settlement','settled',now())`)),
      error => error.cause?.code==='23505', 'database uniqueness prevents duplicate escrow release transactions');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      INSERT INTO public.transactions(user_id,request_id,amount,commission_amount,settlement_amount,type,method,status,settled_at)
      VALUES ('rls-pay-b','rls-pay-request-a',1,0,1,'settlement','manual_settlement','settled',now())`)),
      error => error.cause?.code==='42501', 'finance staff cannot invent a settlement outside completed escrow evidence');

    // The next financial slice, specialist payouts, is owner-scoped and tied
    // to the paired transaction lifecycle with deferred PostgreSQL checking.
    await admin.query(`INSERT INTO public.ledger_entries(transaction_id,actor_id,entry_type,amount,amount_minor,currency,direction,account,status)
      VALUES (gen_random_uuid(),'rls-pay-s','opening_balance',1000000,1000000,'TOMAN','credit','specialist_payable_settled','posted')`);
    const withdrawalTxn = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      INSERT INTO public.transactions(user_id,amount,commission_amount,settlement_amount,type,method,status)
      VALUES ('rls-pay-s',50000,0,50000,'settlement','manual_settlement','created') RETURNING id`));
    const payoutBankInfo = JSON.stringify({cardId:'00000000-0000-4000-8000-000000000123',iban:'IR000000000000000000000000',
      bankName:'Fixture bank',cardHolderName:'Fixture Specialist',maskedPan:'0000********0000'});
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
      VALUES ('rls-pay-specialist',${withdrawalTxn.rows[0].id},50000,50000,'pending',${payoutBankInfo}::jsonb,'TOMAN')`)),
      error => (error.cause?.code ?? error.code)==='42501', 'a customer cannot claim or create another specialist payout');
    const forgedPayoutBankInfo = JSON.stringify({cardId:'00000000-0000-4000-8000-000000000123',iban:'IR000000000000000000000000',
      bankName:'Attacker bank',cardHolderName:'Attacker',maskedPan:'9999********9999'});
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
      VALUES ('rls-pay-specialist',${withdrawalTxn.rows[0].id},50000,50000,'pending',${forgedPayoutBankInfo}::jsonb,'TOMAN')`)),
      error => error.cause?.code==='42501', 'payout cannot forge its bank, account holder or masked destination snapshot');
    const payoutRows = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, async tx => {
      const created = await tx.execute(sql`INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
        VALUES ('rls-pay-specialist',${withdrawalTxn.rows[0].id},50000,50000,'pending',${payoutBankInfo}::jsonb,'TOMAN') RETURNING id`);
      await tx.execute(sql`SELECT public.karixo_ledger_reserve_withdrawal(${created.rows[0].id}::uuid)`).catch(error => {
        throw new Error(`withdrawal reserve failure ${error.cause?.code ?? error.code}: ${error.cause?.message ?? error.message}`);
      });
      return created;
    });
    const payoutId = payoutRows.rows[0].id;
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
      VALUES ('rls-pay-specialist',${withdrawalTxn.rows[0].id},50000,50000,'pending',${payoutBankInfo}::jsonb,'TOMAN')`)),
      error => (error.cause?.code ?? error.code)==='23505', 'one withdrawal transaction can fund at most one payout');
    const payoutOwner = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      SELECT id FROM public.settlements WHERE id=${payoutId}`));
    const payoutForeign = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      SELECT id FROM public.settlements WHERE id=${payoutId}`));
    const payoutFinance = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      SELECT id FROM public.settlements WHERE id=${payoutId}`));
    assert.equal(payoutOwner.rowCount,1,'specialist sees their own withdrawal destination and status');
    assert.equal(payoutForeign.rowCount,0,'other users cannot inspect a specialist payout');
    assert.equal(payoutFinance.rowCount,1,'finance staff retains the authorized payout review lane');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.settlements SET amount=1 WHERE id=${payoutId}`)),
      error => error.cause?.code==='42501', 'finance runtime cannot rewrite payout amount');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, async tx => {
      const created = await tx.execute(sql`INSERT INTO public.transactions(user_id,amount,commission_amount,settlement_amount,type,method,status)
        VALUES ('rls-pay-s',49999,0,49999,'settlement','manual_settlement','created') RETURNING id`);
      await tx.execute(sql`INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
        VALUES ('rls-pay-specialist',${created.rows[0].id},49999,49999,'pending',${payoutBankInfo}::jsonb,'TOMAN')`);
    }), error => error.cause?.code==='42501', 'database enforces the withdrawal minimum atomically');

    const approvePayout = (actor) => withRlsUserTransaction(database, { kind:'user', subject:actor }, async tx => {
      const changed = await tx.execute(sql`UPDATE public.settlements SET status='processing',approved_by=${actor},updated_at=now()
        WHERE id=${payoutId} AND status='pending' RETURNING transaction_id`);
      if (changed.rowCount===0) return false;
      await tx.execute(sql`UPDATE public.transactions SET status='payment_pending',updated_at=now() WHERE id=${changed.rows[0].transaction_id}`);
      return true;
    });
    const payoutRace = await Promise.all([approvePayout('rls-pay-finance'),approvePayout('rls-pay-finance2')]);
    assert.equal(payoutRace.filter(Boolean).length,1,'concurrent staff decisions can approve a payout only once');
    const payoutApprover = payoutRace[0] ? 'rls-pay-finance' : 'rls-pay-finance2';
    const payoutChecker = payoutApprover === 'rls-pay-finance' ? 'rls-pay-finance2' : 'rls-pay-finance';
    const payoutTransactionId = withdrawalTxn.rows[0].id;
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:payoutApprover }, async tx => {
      await tx.execute(sql`UPDATE public.settlements SET status='completed',processed_at=now(),
        provider_reference='forged-same-reviewer',updated_at=now() WHERE id=${payoutId}`);
    }), error => error.cause?.code==='42501', 'payout completion requires a distinct checker');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:payoutChecker }, tx => tx.execute(sql`
      UPDATE public.settlements SET status='completed',processed_at=now(),provider_reference='missing-ledger-update',updated_at=now()
      WHERE id=${payoutId}`)), error => error.cause?.code==='23514',
      'settlement completion rolls back unless its transaction ledger reaches the same terminal state');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:payoutChecker }, tx => tx.execute(sql`
      UPDATE public.transactions SET status='settled',gateway_ref='ledger-only',settled_at=now(),updated_at=now()
      WHERE id=${payoutTransactionId}`)), error => error.cause?.code==='23514',
      'ledger cannot independently mark a payout complete while its settlement remains processing');
    const payoutState = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      SELECT s.status::text AS payout_status,t.status::text AS transaction_status FROM public.settlements s
      JOIN public.transactions t ON t.id=s.transaction_id WHERE s.id=${payoutId}`));
    assert.deepEqual(payoutState.rows[0],{payout_status:'processing',transaction_status:'payment_pending'},
      'failed payout completion left both rows unchanged');
    const payoutReference = 'bank-transfer-fixture-01';
    const payoutCompletedAt = new Date();
    await withRlsUserTransaction(database, { kind:'user', subject:payoutChecker }, async tx => {
      await tx.execute(sql`UPDATE public.settlements SET status='completed',processed_at=${payoutCompletedAt},
        provider_reference=${payoutReference},updated_at=${payoutCompletedAt} WHERE id=${payoutId}`);
      await tx.execute(sql`UPDATE public.transactions SET status='settled',gateway_ref=${payoutReference},
        settled_at=${payoutCompletedAt},updated_at=${payoutCompletedAt} WHERE id=${payoutTransactionId}`);
    });
    const payoutRollbackReservation = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, async tx => {
      const transaction = await tx.execute(sql`INSERT INTO public.transactions(user_id,amount,commission_amount,settlement_amount,type,method,status)
        VALUES ('rls-pay-s',60000,0,60000,'settlement','manual_settlement','created') RETURNING id`);
      const payout = await tx.execute(sql`INSERT INTO public.settlements(specialist_id,transaction_id,amount,amount_minor,status,bank_info,currency)
        VALUES ('rls-pay-specialist',${transaction.rows[0].id},60000,60000,'pending',${payoutBankInfo}::jsonb,'TOMAN') RETURNING id`);
      await tx.execute(sql`SELECT public.karixo_ledger_reserve_withdrawal(${payout.rows[0].id}::uuid)`);
      return { transaction: transaction.rows[0], payout: payout.rows[0] };
    });
    const rejectAt = new Date();
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.settlements SET status='failed',processed_at=${rejectAt},updated_at=${rejectAt}
      WHERE id=${payoutRollbackReservation.payout.id}`)), error => error.cause?.code==='23514',
      'rejection rolls back unless returned funds and ledger status are transactionally synchronized');
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, async tx => {
      await tx.execute(sql`UPDATE public.settlements SET status='failed',processed_at=${rejectAt},updated_at=${rejectAt}
        WHERE id=${payoutRollbackReservation.payout.id}`);
      await tx.execute(sql`UPDATE public.transactions SET status='cancelled',updated_at=${rejectAt}
        WHERE id=${payoutRollbackReservation.transaction.id}`);
      await tx.execute(sql`SELECT public.karixo_ledger_reverse_withdrawal(${payoutRollbackReservation.payout.id}::uuid)`);
    });
    const rejectedState = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      SELECT s.status::text AS payout_status,t.status::text AS transaction_status FROM public.settlements s
      JOIN public.transactions t ON t.id=s.transaction_id WHERE s.id=${payoutRollbackReservation.payout.id}`));
    assert.deepEqual(rejectedState.rows[0],{payout_status:'failed',transaction_status:'cancelled'},
      'rejected payouts have matching cancelled transaction evidence');

    // A distinct captured-but-not-yet-released escrow exercises the refund
    // workflow without trying to refund funds already settled in the fixture.
    const refundPaymentId = 'rls-pay-refund-b';
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.payments(id,request_id,user_id,amount,commission_amount,settlement_amount,status,
        currency,amount_minor,idempotency_key,provider,customer_fee_amount,specialist_fee_amount,platform_fee_amount)
      VALUES (${refundPaymentId},'rls-pay-request-b','rls-pay-b',100,10,90,'payment_pending',
        'TOMAN',100,'rls-pay-refund-key','mock',0,10,10)`));
    const refundCaptureAt = new Date();
    const refundCaptureTxn = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      await authorizePaymentMutation(tx,refundPaymentId,'provider_outcome','rls-pay-b');
      await tx.execute(sql`UPDATE public.payments SET status='created',gateway_ref='rls-refund-b',
        gateway_url='https://gateway.invalid/refund-fixture',updated_at=${refundCaptureAt} WHERE id=${refundPaymentId}`);
      await authorizePaymentMutation(tx,refundPaymentId,'capture','rls-pay-b');
      await tx.execute(sql`UPDATE public.payments SET status='paid',paid_at=${refundCaptureAt},updated_at=${refundCaptureAt}
        WHERE id=${refundPaymentId}`);
      const transaction = await tx.execute(sql`INSERT INTO public.transactions(user_id,request_id,payment_id,amount,
        commission_amount,settlement_amount,type,method,status,gateway_ref,paid_at)
        VALUES ('rls-pay-b','rls-pay-request-b',${refundPaymentId},100,10,90,'payment','online_gateway','paid',
          'rls-refund-b',${refundCaptureAt}) RETURNING id`);
      await tx.execute(sql`SELECT public.karixo_ledger_capture_payment(${refundPaymentId},${transaction.rows[0].id}::uuid)`);
      return transaction.rows[0];
    });
    const refundEscrowRows = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      await tx.execute(sql`INSERT INTO public.escrows(transaction_id,request_id,client_id,specialist_id,amount,
        commission_rate,commission_amount,settlement_amount,status)
        VALUES (${refundCaptureTxn.id},'rls-pay-request-b','rls-pay-client-b','rls-pay-specialist',100,10,10,90,'held_in_escrow')`);
      return tx.execute(sql`SELECT id FROM public.escrows WHERE request_id='rls-pay-request-b'`);
    });
    const refundEscrowId = refundEscrowRows.rows[0].id;
    const submitRefund = () => withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.refunds(request_id,payment_id,customer_id,amount,reason,description,status,currency)
      VALUES ('rls-pay-request-b',${refundPaymentId},'rls-pay-b',100,'fixture','Verified PostgreSQL refund fixture description','requested','TOMAN')
      RETURNING id`));
    const refundRace = await Promise.allSettled([submitRefund(),submitRefund()]);
    assert.equal(refundRace.filter(result=>result.status==='fulfilled').length,1,
      'concurrent requests cannot open two active refunds for one request');
    const refundRows = refundRace.find(result=>result.status==='fulfilled').value;
    const refundId = refundRows.rows[0].id;
    const ownRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      SELECT id FROM public.refunds WHERE id=${refundId}`));
    const foreignRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      SELECT id FROM public.refunds WHERE id=${refundId}`));
    const specialistRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-s' }, tx => tx.execute(sql`
      SELECT id FROM public.refunds WHERE id=${refundId}`));
    assert.equal(ownRefund.rowCount,1,'refund is visible to its customer');
    assert.equal(foreignRefund.rowCount,0,'another customer cannot read refund records');
    assert.equal(specialistRefund.rowCount,1,'assigned specialist may read related refund records');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.refunds(request_id,payment_id,customer_id,amount,reason,description,status,currency)
      VALUES ('rls-pay-request-a','rls-pay-a','rls-pay-b',100,'forged','Unrelated foreign refund request','requested','TOMAN')`)),
      error => (error.cause?.code ?? error.code)==='42501', 'foreign customer cannot insert or claim another refund');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, tx => tx.execute(sql`
      INSERT INTO public.refunds(request_id,payment_id,customer_id,amount,reason,description,status,currency)
      VALUES ('rls-pay-request-b',${refundPaymentId},'rls-pay-b',99,'forged amount','A refund request with a client supplied amount','requested','TOMAN')`)),
      error => (error.cause?.message ?? error.message).includes('invalid refund request binding'),
      'refund amount must bind exactly to the captured payment');
    const foreignReview = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, tx => tx.execute(sql`
      UPDATE public.refunds SET status='approved' WHERE id=${refundId}`));
    assert.equal(foreignReview.rowCount,0,'customer cannot approve their own refund');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.refunds SET amount=1 WHERE id=${refundId}`)),
      error => error.cause?.code==='42501', 'runtime ACL forbids changing refund amount');
    const approveRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.refunds SET status='approved',reviewed_by='rls-pay-finance',reviewed_at=now(),updated_at=now()
      WHERE id=${refundId} AND status='requested'`));
    const startRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.refunds SET status='processing',updated_at=now() WHERE id=${refundId} AND status='approved'`));
    const finishRefund = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, async tx => {
      await tx.execute(sql`UPDATE public.escrows SET status='refund_processing',updated_at=now() WHERE id=${refundEscrowId}`);
      await authorizePaymentMutation(tx,refundPaymentId,'refund_start','rls-pay-finance');
      await tx.execute(sql`UPDATE public.payments SET status='refund_processing',updated_at=now() WHERE id=${refundPaymentId}`);
      await tx.execute(sql`SELECT public.karixo_ledger_complete_refund(${refundId}::uuid,'rls-pay-s',${refundPaymentId},
        ${refundCaptureTxn.id}::uuid,90)`).catch(error => {
          throw new Error(`refund posting failure ${error.cause?.code ?? error.code}: ${error.cause?.message ?? error.message}`);
        });
      await tx.execute(sql`UPDATE public.escrows SET status='refunded',updated_at=now() WHERE id=${refundEscrowId}`);
      await authorizePaymentMutation(tx,refundPaymentId,'refund_finish','rls-pay-finance');
      await tx.execute(sql`UPDATE public.payments SET status='refunded',updated_at=now() WHERE id=${refundPaymentId}`);
      return tx.execute(sql`UPDATE public.refunds SET status='completed',completed_at=now(),
        provider_reference='refund-provider-ref-1',updated_at=now()
        WHERE id=${refundId} AND status='processing'`);
    });
    assert.equal(approveRefund.rowCount,1,'finance staff may approve a refund with reviewer evidence');
    assert.equal(startRefund.rowCount,1,'finance staff may start the approved refund');
    assert.equal(finishRefund.rowCount,1,'finance staff may complete it with provider evidence');
    await assert.rejects(withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx => tx.execute(sql`
      UPDATE public.refunds SET status='approved',updated_at=now() WHERE id=${refundId}`)),
      error => (error.cause?.message ?? error.message).includes('invalid refund state transition'),
      'refund lifecycle cannot move backwards');

    // Independently prove the documented owner/superuser exception is a
    // narrowly held break-glass boundary: both principals can bypass triggers
    // in this isolated fixture, while the Runtime role above cannot become one.
    const ownerIdentity = await tableOwner.query(`SELECT session_user,current_user,
      (SELECT rolname FROM pg_roles WHERE oid=(SELECT relowner FROM pg_class WHERE oid='public.escrows'::regclass)) AS escrow_owner`);
    assert.deepEqual(ownerIdentity.rows[0], { session_user:'karixo_migrator',current_user:'karixo_migrator',escrow_owner:'karixo_migrator' });
    await tableOwner.query('BEGIN');
    try {
      assert.equal((await tableOwner.query("UPDATE public.payments SET amount=777 WHERE id='rls-pay-a' RETURNING amount")).rows[0].amount,'777.00');
      assert.equal((await tableOwner.query('UPDATE public.transactions SET amount=777 WHERE id=$1 RETURNING amount',[paidTxn.rows[0].id])).rows[0].amount,'777.00');
      assert.equal((await tableOwner.query('UPDATE public.escrows SET amount=777 WHERE id=$1 RETURNING amount',[escrowId])).rows[0].amount,'777.00');
      assert.equal((await tableOwner.query('UPDATE public.refunds SET amount=777 WHERE id=$1 RETURNING amount',[refundId])).rows[0].amount,'777.00');
    } finally { await tableOwner.query('ROLLBACK'); }
    const { rows: [adminRole] } = await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname=session_user');
    assert.equal(adminRole.rolsuper,true,'fixture admin is the only superuser trust-boundary probe');
    await admin.query('BEGIN');
    try {
      assert.equal((await admin.query("UPDATE public.payments SET amount=778 WHERE id='rls-pay-a' RETURNING amount")).rows[0].amount,'778.00');
      assert.equal((await admin.query('UPDATE public.escrows SET amount=778 WHERE id=$1 RETURNING amount',[escrowId])).rows[0].amount,'778.00');
      assert.equal((await admin.query('UPDATE public.refunds SET amount=778 WHERE id=$1 RETURNING amount',[refundId])).rows[0].amount,'778.00');
    } finally { await admin.query('ROLLBACK'); }

    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-a' }, async tx => {
      assert.equal((await tx.execute(sql`UPDATE public.transactions SET status='refunded' WHERE payment_id='rls-pay-a'`)).rowCount,0,
        'payment owner cannot rewrite the captured transaction status');
    });
    await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-b' }, async tx => {
      assert.equal((await tx.execute(sql`SELECT id FROM public.transactions WHERE payment_id='rls-pay-a'`)).rowCount,0,
        'transactions are hidden from other users');
      await assert.rejects(tx.execute(sql`INSERT INTO public.transactions(user_id,request_id,payment_id,amount,
        commission_amount,settlement_amount,type,method,status,gateway_ref)
        VALUES ('rls-pay-a','rls-pay-request-a','rls-pay-a',100,10,90,'payment','online_gateway','paid','rls-ref-a')`),
        error => (error.cause?.code ?? error.code) === '42501', 'foreign transaction cannot be forged');
    });
    const staffPayments = await withRlsUserTransaction(database, { kind:'user', subject:'rls-pay-finance' }, tx =>
      tx.execute(sql`SELECT count(*)::int AS n FROM public.payments`));
    assert.equal(staffPayments.rows[0].n,3,'finance staff retains the authorized cross-user review lane');

    // Exercise the RLS boundary against the application's real chat tables.
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES
      ('rls-chat-a','09990000101','client',true),('rls-chat-b','09990000102','specialist',true),
      ('rls-chat-c','09990000103','client',true),('rls-chat-support','09990000104','support_agent',true),
      ('rls-chat-finance','09990000105','financial_manager',true),('rls-chat-admin','09990000106','super_admin',true)`);
    await admin.query(`INSERT INTO public.client_profiles(id,user_id) VALUES
      ('rls-chat-client-a','rls-chat-a'),('rls-chat-client-c','rls-chat-c')`);
    await admin.query("INSERT INTO public.specialist_profiles(id,user_id) VALUES ('rls-chat-specialist-b','rls-chat-b')");
    await admin.query("INSERT INTO public.categories(id,name,slug) VALUES ('rls-chat-category','Fixture','rls-chat-category')");
    await admin.query(`INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,status,selected_specialist_id) VALUES
      ('rls-chat-request-a','rls-chat-client-a','rls-chat-a','rls-chat-category','Fixture request','Fixture request body','specialist_selected','rls-chat-specialist-b'),
      ('rls-chat-request-create','rls-chat-client-a','rls-chat-a','rls-chat-category','Creation workflow','Creation workflow body','specialist_selected','rls-chat-specialist-b'),
      ('rls-chat-request-probe','rls-chat-client-a','rls-chat-a','rls-chat-category','Probe workflow','Probe workflow body','specialist_selected','rls-chat-specialist-b')`);
    await admin.query(`INSERT INTO public.conversations(id,request_id,customer_id,specialist_id,status,participant_ids)
      VALUES ('rls-chat-conv-a','rls-chat-request-a','rls-chat-a','rls-chat-specialist-b','active','["rls-chat-a","rls-chat-b"]'::jsonb),
        ('rls-chat-conv-c',NULL,'rls-chat-c','rls-chat-specialist-b','active','["rls-chat-c","rls-chat-b"]'::jsonb)`);
    await admin.query(`INSERT INTO public.messages(id,conversation_id,sender_id,content)
      VALUES ('00000000-0000-4000-8000-000000000101','rls-chat-conv-a','rls-chat-a','A private message'),
        ('00000000-0000-4000-8000-000000000102','rls-chat-conv-c','rls-chat-c','C private message')`);

    // Sensitive business records exercise Request/Offer, Booking, and Support RLS.
    await admin.query("INSERT INTO public.services(id,category_id,name,slug) VALUES ('rls-chat-service','rls-chat-category','Fixture service','rls-chat-service')");
    await admin.query(`INSERT INTO public.requests(id,client_id,user_id,category_id,service_id,title,description,address,status,selected_specialist_id,attachments)
      VALUES ('rls-wf-request-open','rls-chat-client-a','rls-chat-a','rls-chat-category','rls-chat-service','Public title','Public body, private owner fields','Private address A','waiting_for_offers',NULL,'[\"/private/owner-a\"]'),
        ('rls-wf-request-other','rls-chat-client-c','rls-chat-c','rls-chat-category','rls-chat-service','Other title','Other body','Private address C','waiting_for_offers',NULL,'[]'),
        ('rls-wf-request-market','rls-chat-client-c','rls-chat-c','rls-chat-category','rls-chat-service','Market title','Market body','Private address C','offers_received',NULL,'[]'),
        ('rls-wf-request-selected','rls-chat-client-c','rls-chat-c','rls-chat-category','rls-chat-service','Selected title','Selected body','Private address C','specialist_selected','rls-chat-specialist-b','[]')`);
    await admin.query(`INSERT INTO public.offers(id,request_id,specialist_id,user_id,price,status)
      VALUES ('rls-wf-offer-own','rls-wf-request-other','rls-chat-specialist-b','rls-chat-b',100,'pending'),
        ('rls-wf-offer-owner','rls-wf-request-open','rls-chat-specialist-b','rls-chat-b',110,'pending')`);
    await admin.query(`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,price,auto_release_at)
      VALUES ('rls-wf-booking-a','rls-chat-specialist-b','rls-chat-client-a','rls-chat-a','rls-chat-service',current_date+10,'10:00','11:00','waiting_confirmation',100,clock_timestamp()-interval '1 hour'),
        ('rls-wf-booking-c','rls-chat-specialist-b','rls-chat-client-c','rls-chat-c','rls-chat-service',current_date+11,'10:00','11:00','pending',120,NULL)`);
    await admin.query("UPDATE public.requests SET created_at=clock_timestamp()-interval '40 days' WHERE id='rls-wf-request-market'");
    await admin.query(`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,to_status,action,description)
      VALUES ('rls-wf-booking-a','rls-chat-a','client','pending','request','Owner event')`);
    await admin.query(`INSERT INTO public.customer_booking_stats(id,client_id,user_id,total_bookings)
      VALUES ('rls-wf-stats-a','rls-chat-client-a','rls-chat-a',1),('rls-wf-stats-c','rls-chat-client-c','rls-chat-c',1)`);
    await admin.query(`INSERT INTO public.tickets(id,user_id,subject,description,status,team)
      VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-a','Ticket A','Private support A','open','support'),
        ('00000000-0000-4000-8000-000000000202','rls-chat-c','Ticket C','Private support C','open','support'),
        ('00000000-0000-4000-8000-000000000203','rls-chat-a','Routing fixture','Signed routing test','open','support')`);
    const ticketAttachmentId=crypto.randomUUID();
    await admin.query(`INSERT INTO public.stored_files(id,owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility)
      VALUES ($1,'rls-chat-a','attachments',$2,'general','application/pdf',321,'private')`,
      [ticketAttachmentId,`attachments/tickets/${ticketAttachmentId}.pdf`]);
    await admin.query(`INSERT INTO public.ticket_messages(id,ticket_id,sender_id,content,is_internal,author_role)
      VALUES ('00000000-0000-4000-8000-000000000301','00000000-0000-4000-8000-000000000201','rls-chat-a','Public customer reply',false,'client'),
        ('00000000-0000-4000-8000-000000000302','00000000-0000-4000-8000-000000000201','rls-chat-support','Internal agent note',true,'support_agent')`);
    await admin.query(`INSERT INTO public.ticket_events(id,ticket_id,actor_id,actor_role,type,note,visibility)
      VALUES ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000201','rls-chat-a','client','created','Public event','public'),
        ('00000000-0000-4000-8000-000000000402','00000000-0000-4000-8000-000000000201','rls-chat-support','support_agent','internal_note','Hidden event','staff')`);

    assert.equal((await runtime.query("SELECT id FROM public.requests WHERE id LIKE 'rls-wf-%'")).rowCount,0,
      'no RLS identity cannot read private request rows');
    const publicProjection=await runtime.query("SELECT * FROM public.karixo_marketplace_requests WHERE id='rls-wf-request-market'");
    assert.equal(publicProjection.rowCount,1,'anonymous marketplace read uses the curated safe view');
    assert.equal(publicProjection.rows[0].live_offer_count,0);
    assert.equal(Object.hasOwn(publicProjection.rows[0],'address') || Object.hasOwn(publicProjection.rows[0],'user_id'),false,
      'marketplace projection contains no address or owner identity columns');
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL ROLE karixo_worker');
      assert.equal((await admin.query("SELECT id,status FROM public.requests WHERE id='rls-wf-request-market'")).rowCount,1,
        'maintenance worker can read an expired request through its dedicated lane');
      assert.equal((await admin.query("UPDATE public.requests SET status='cancelled',updated_at=clock_timestamp() WHERE id='rls-wf-request-market'")).rowCount,1,
        'worker can only perform the expiry transition to cancelled');
      await admin.query('SAVEPOINT worker_request_scope');
      await assert.rejects(admin.query("SELECT description FROM public.requests WHERE id='rls-wf-request-other'"),/permission denied/i,
        'worker cannot inspect request descriptions');
      await admin.query('ROLLBACK TO SAVEPOINT worker_request_scope');
      assert.equal((await admin.query("SELECT id,status,auto_release_at FROM public.bookings WHERE id='rls-wf-booking-a'")).rowCount,1,
        'worker can inspect only due waiting-confirmation bookings');
      assert.equal((await admin.query(`UPDATE public.bookings SET status='customer_confirmed',customer_confirmed_at=clock_timestamp(),auto_release_at=NULL,updated_at=clock_timestamp()
        WHERE id='rls-wf-booking-a' AND status='waiting_confirmation'`)).rowCount,1,
        'worker can perform the guarded automatic confirmation transition');
      assert.equal((await admin.query(`UPDATE public.bookings SET status='customer_confirmed',customer_confirmed_at=clock_timestamp(),auto_release_at=NULL,updated_at=clock_timestamp()
        WHERE id='rls-wf-booking-c'`)).rowCount,0,'worker cannot transition a non-due booking');
      assert.equal((await admin.query(`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES ('rls-wf-booking-a',NULL,'system','waiting_confirmation','customer_confirmed','auto_release')`)).rowCount,1,
        'worker can append only the corresponding system auto-release event');
      await admin.query('SAVEPOINT worker_booking_scope');
      await assert.rejects(admin.query("SELECT price FROM public.bookings WHERE id='rls-wf-booking-a'"),/permission denied/i,
        'worker cannot inspect booking price');
      await admin.query('ROLLBACK TO SAVEPOINT worker_booking_scope');
      await assert.rejects(admin.query(`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES ('rls-wf-booking-c',NULL,'system','pending','customer_confirmed','auto_release')`),/row-level security/i,
        'worker cannot fabricate auto-release history for an unrelated booking');
    } finally { await admin.query('ROLLBACK'); }
    const ownedRequest=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id,address,attachments FROM public.requests WHERE id='rls-wf-request-open'`));
    assert.deepEqual(ownedRequest.rows[0],{id:'rls-wf-request-open',address:'Private address A',attachments:['/private/owner-a']},
      'request owner retains private address and attachment access');
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,status)
      VALUES ('rls-wf-request-insert','rls-chat-client-a','rls-chat-a','rls-chat-category','Owner request','Valid owner body','waiting_for_offers')`));
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,status)
      VALUES ('rls-wf-request-forged','rls-chat-client-c','rls-chat-c','rls-chat-category','Forged request','Bad owner','waiting_for_offers')`)),
      error=>(error.cause?.code??error.code)==='42501','request insert cannot forge another client');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.requests WHERE id='rls-wf-request-open'`))).rowCount,0,
      'other customer cannot read private request row');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.requests WHERE id='rls-wf-request-market'`))).rowCount,0,
      'unrelated specialist reaches open request only through the safe marketplace projection');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.requests WHERE id='rls-wf-request-selected'`))).rowCount,1,
      'selected specialist retains access to the private project request');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.offers WHERE id='rls-wf-offer-own'`))).rowCount,1,
      'specialist can read their own offer');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.offers WHERE id='rls-wf-offer-owner'`))).rowCount,1,
      'request owner can read offers received on their own request');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.offers WHERE id='rls-wf-offer-own'`))).rowCount,0,
      'request owner cannot inspect another customer’s offers');
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`
      INSERT INTO public.offers(id,request_id,specialist_id,user_id,price,status)
      VALUES ('rls-wf-offer-insert','rls-wf-request-market','rls-chat-specialist-b','rls-chat-b',90,'pending')`));
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.offers(id,request_id,specialist_id,user_id,price,status)
      VALUES ('rls-wf-offer-forged','rls-wf-request-market','rls-chat-specialist-b','rls-chat-a',80,'pending')`)),
      error=>(error.cause?.code??error.code)==='42501','offer submission binds specialist profile to the verified user');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.bookings WHERE id='rls-wf-booking-a'`))).rowCount,1,
      'booking owner sees their booking');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.bookings WHERE id='rls-wf-booking-a'`))).rowCount,1,
      'booked specialist sees the booking');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.bookings WHERE id='rls-wf-booking-a'`))).rowCount,0,
      'unrelated user cannot read booking');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`UPDATE public.bookings SET status='cancelled' WHERE id='rls-wf-booking-a' RETURNING id`))).rowCount,0,
      'unrelated user cannot mutate another participant’s booking');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`DELETE FROM public.bookings WHERE id='rls-wf-booking-a'`)),
      error=>(error.cause?.code??error.code)==='42501','even a booking participant has no direct DELETE capability');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.booking_events WHERE booking_id='rls-wf-booking-a'`))).rowCount,0,
      'booking audit events inherit participant visibility');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,price)
      VALUES ('rls-wf-forged-booking','rls-chat-specialist-b','rls-chat-client-c','rls-chat-c','rls-chat-service',current_date+12,'10:00','11:00',99)`)),
      error=>(error.cause?.code??error.code)==='42501','client cannot forge another booking owner');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT user_id FROM public.customer_booking_stats WHERE user_id='rls-chat-c'`))).rowCount,0,
      'customer reliability statistics are owner-private');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      UPDATE public.customer_booking_stats SET is_blocked=true,total_bookings=999 WHERE user_id='rls-chat-a'`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot self-adjust trust restrictions or booking counters');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.customer_booking_stats(id,client_id,user_id,is_blocked,total_bookings)
      VALUES ('rls-forged-stats','rls-chat-client-a','rls-chat-a',false,0)`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot mint a replacement stats row with attacker-chosen trust fields');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.tickets`))).rowCount,2,
      'customer support list contains only own tickets');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.ticket_messages WHERE ticket_id='00000000-0000-4000-8000-000000000201'`))).rowCount,1,
      'customer sees public replies but not internal messages');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.ticket_events WHERE ticket_id='00000000-0000-4000-8000-000000000201'`))).rowCount,1,
      'customer sees only public ticket history');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.tickets WHERE id='00000000-0000-4000-8000-000000000201'`))).rowCount,0,
      'other customer cannot read a support case');
    const supportTicketRows=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`SELECT id FROM public.tickets ORDER BY id`));
    assert.equal(supportTicketRows.rowCount,3,'authorized support staff see their queue');
    // 0102/0106 fixture: a marketplace relationship with NO conversation, so
    // only the marketplace-counterpart branch of the users policy can expose
    // these rows. Every other fixture pair already shares a conversation.
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES
      ('rls-mkt-client','09990000121','client',true),('rls-mkt-spec','09990000122','specialist',true)`);
    await admin.query(`INSERT INTO public.client_profiles(id,user_id) VALUES ('rls-mkt-client-profile','rls-mkt-client')`);
    await admin.query(`INSERT INTO public.specialist_profiles(id,user_id) VALUES ('rls-mkt-specialist','rls-mkt-spec')`);
    await admin.query(`INSERT INTO public.requests(id,client_id,user_id,category_id,title,description,status,selected_specialist_id)
      VALUES ('rls-mkt-request','rls-mkt-client-profile','rls-mkt-client','rls-chat-category','Marketplace only','No conversation fixture','specialist_selected','rls-mkt-specialist')`);
    await admin.query(`INSERT INTO public.offers(id,request_id,specialist_id,user_id,price,status)
      VALUES ('rls-mkt-offer','rls-mkt-request','rls-mkt-specialist','rls-mkt-spec',150,'pending')`);
    const mktSees=async(subject,target)=>(await withRlsUserTransaction(database,{kind:'user',subject},
      tx=>tx.execute(sql`SELECT id FROM public.users WHERE id=${target}`))).rowCount;
    assert.equal(await mktSees('rls-mkt-client','rls-mkt-spec'),1,
      '0106: a request owner sees their selected specialist before any conversation exists');
    assert.equal(await mktSees('rls-mkt-spec','rls-mkt-client'),1,
      '0106: an offering specialist sees the request owner they bid on');
    assert.equal(await mktSees('rls-chat-c','rls-mkt-spec'),0,
      '0106: a user with no marketplace or chat relationship still sees nothing');
    assert.equal(await mktSees('rls-chat-support','rls-mkt-spec'),1,
      '0106: support staff keep the cross-user review lane');
    // Tear the fixture down immediately: it borrows rls-chat-category, which a
    // later stage deletes, and leaving it behind would also skew counts.
    await admin.query(`DELETE FROM public.offers WHERE id='rls-mkt-offer'`);
    await admin.query(`DELETE FROM public.requests WHERE id='rls-mkt-request'`);
    await admin.query(`DELETE FROM public.specialist_profiles WHERE id='rls-mkt-specialist'`);
    await admin.query(`DELETE FROM public.client_profiles WHERE id='rls-mkt-client-profile'`);
    await admin.query(`DELETE FROM public.users WHERE id=ANY($1::text[])`,[['rls-mkt-client','rls-mkt-spec']]);

    const usersAclAudit=await admin.query(`SELECT c.relrowsecurity AS rls,
      has_table_privilege('karixo_runtime','public.users','SELECT') AS can_select,
      has_table_privilege('karixo_runtime','public.users','INSERT') AS can_insert,
      has_table_privilege('karixo_runtime','public.users','UPDATE') AS can_update,
      has_table_privilege('karixo_runtime','public.users','DELETE') AS can_delete
      FROM pg_class c WHERE c.oid='public.users'::regclass`);
    assert.deepEqual(usersAclAudit.rows[0],{rls:true,can_select:true,can_insert:true,can_update:true,can_delete:false},
      'users is RLS-enabled with identity-bound policies; table-wide hard-delete stays revoked');
    assert.equal((await runtime.query('SELECT id FROM public.users LIMIT 1')).rowCount,0,
      '0102 closed the audit finding: unscoped runtime SQL enumerates no account IDs');
    assert.equal((await runtime.query('SELECT count(*)::int AS n FROM public.users')).rows[0].n,0,
      'unscoped runtime SQL cannot count the account table either');
    const appealAcl=await admin.query(`SELECT c.relrowsecurity AS rls,
      has_table_privilege('karixo_runtime','public.appeals','SELECT') AS table_select,
      has_table_privilege('karixo_runtime','public.appeals','INSERT') AS table_insert,
      has_table_privilege('karixo_runtime','public.appeals','UPDATE') AS table_update,
      has_table_privilege('karixo_runtime','public.appeals','DELETE') AS table_delete,
      has_column_privilege('karixo_runtime','public.appeals','status','INSERT') AS status_insert,
      has_column_privilege('karixo_runtime','public.appeals','reviewed_by','INSERT') AS reviewer_insert
      FROM pg_class c WHERE c.oid='public.appeals'::regclass`);
    assert.deepEqual(appealAcl.rows[0],{rls:true,table_select:true,table_insert:false,table_update:false,table_delete:false,
      status_insert:true,reviewer_insert:true},'appeal relation is RLS-enabled with owner-scoped reads, column-scoped insert only, and a trigger-enforced null reviewer state');
    const appeal=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const inserted=await tx.execute(sql`INSERT INTO public.appeals(user_id,related_id,related_type,reason,evidence,status)
        VALUES ('rls-chat-a','rls-chat-a','restriction','I want this account restriction reviewed.','["supporting detail"]'::jsonb,'PENDING') RETURNING id`);
      return inserted.rows[0].id;
    });
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.appeals WHERE id=${appeal}`))).rowCount,1,
      'appeal owner can read their own submission');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.appeals WHERE id=${appeal}`))).rowCount,0,
      'another customer cannot read private appeal details');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`SELECT id FROM public.appeals WHERE id=${appeal}`))).rowCount,0,
      'support staff with user-view permission cannot read private appeals');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-admin'},tx=>tx.execute(sql`SELECT id FROM public.appeals WHERE id=${appeal}`))).rowCount,1,
      'admin can review appeals');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.appeals(user_id,related_id,related_type,reason,evidence,status)
      VALUES ('rls-chat-b','rls-chat-b','restriction','Forged owner appeal body.','[]'::jsonb,'PENDING')`)),
      error=>['42501','23514'].includes(error.cause?.code??error.code),'customer cannot create an appeal for another account');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.appeals(user_id,related_id,related_type,reason,evidence,status)
      VALUES ('rls-chat-a','rls-chat-b','restriction','Foreign account restriction.','[]'::jsonb,'PENDING')`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot appeal a restriction on another account');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`UPDATE public.appeals SET status='APPROVED' WHERE id=${appeal}`)),
      error=>/permission denied|row-level security/i.test(error.cause?.message??error.message),'applicant cannot decide or rewrite an appeal');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`DELETE FROM public.appeals WHERE id=${appeal}`)),
      error=>/permission denied|row-level security/i.test(error.cause?.message??error.message),'applicant cannot delete appeal evidence/history');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.appeals(user_id,related_id,related_type,reason,evidence,status)
      VALUES ('rls-chat-a','rls-chat-a','restriction','Concurrent duplicate appeal.','[]'::jsonb,'PENDING')`)),
      error=>(error.cause?.code??error.code)==='23505','duplicate open appeal is rejected by the database even when bypassing the API');
    const selectedAgent=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      SELECT public.karixo_rls_ticket_least_loaded_agent('00000000-0000-4000-8000-000000000203') AS agent_id`));
    assert.ok(selectedAgent.rows[0].agent_id,'ticket owner can request only a best-agent projection for their own unassigned ticket');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`
      SELECT public.karixo_rls_ticket_least_loaded_agent('00000000-0000-4000-8000-000000000203') AS agent_id`))).rows[0].agent_id,null,
      'unrelated customers cannot inspect or route another owner ticket');
    const createdTicket = await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const inserted=await tx.execute(sql`INSERT INTO public.tickets(user_id,subject,description,status,priority,category,team)
        VALUES ('rls-chat-a','Authorized insert','Created by verified customer','open','normal','technical','support') RETURNING id`);
      const id=inserted.rows[0].id;
      await tx.execute(sql`INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,to_value,visibility)
        VALUES (${id},'rls-chat-a','client','created','technical','public')`);
      return id;
    });
    assert.ok(createdTicket,'ticket owner may create an initial valid ticket only with its public creation event');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.tickets(user_id,subject,description,status,priority,category,team)
      VALUES ('rls-chat-a','Missing event','This ticket must not commit without its creation event','open','normal','technical','support')`)),
      error=>(error.cause?.code??error.code)==='23514','ticket insertion without its creation-ledger event is rolled back');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.tickets(user_id,subject,description,status,priority,category,team)
      VALUES ('rls-chat-c','Forged ticket','Another user','open','normal','technical','support')`)),
      error=>['42501','23514'].includes(error.cause?.code??error.code),'customer cannot create a ticket for another account');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.disputes(request_id,filed_by_id,filed_by_role,reason,description,evidence,status)
      VALUES ('rls-chat-request-create','rls-chat-a','client','Unpaired dispute','Missing support ticket','[]'::jsonb,'opened')`)),
      error=>(error.cause?.code??error.code)==='23514','a participant cannot commit an arbitration case without its linked support ticket');
    const dispute = await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const ticket=await tx.execute(sql`INSERT INTO public.tickets(user_id,subject,description,status,priority,category,team,related_request_id)
        VALUES ('rls-chat-a','Fixture dispute ticket','Participant filed','open','high','dispute','moderation','rls-chat-request-a') RETURNING id`);
      const created=await tx.execute(sql`INSERT INTO public.disputes(request_id,filed_by_id,filed_by_role,reason,description,evidence,status)
        VALUES ('rls-chat-request-a','rls-chat-a','client','Fixture dispute','Participant filed','[]'::jsonb,'opened') RETURNING id`);
      await tx.execute(sql`INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,to_value,note,visibility)
        VALUES (${ticket.rows[0].id},'rls-chat-a','client','created','dispute','پرونده داوری مرتبط نیز ایجاد شد','public')`);
      return created;
    });
    assert.equal(dispute.rowCount,1,'request participant may create a scoped arbitration case only atomically with its ticket');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-b'},tx=>tx.execute(sql`SELECT id FROM public.disputes WHERE id=${dispute.rows[0].id}`))).rowCount,1,
      'selected specialist may see the linked dispute as a request participant');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.disputes WHERE id=${dispute.rows[0].id}`))).rowCount,0,
      'unrelated customer cannot inspect arbitration evidence');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-finance'},tx=>tx.execute(sql`
      INSERT INTO public.disputes(request_id,filed_by_id,filed_by_role,reason,description,evidence,status)
      VALUES ('rls-chat-request-a','rls-chat-finance','financial_manager','Forged dispute','Not a participant','[]'::jsonb,'opened')`)),
      error=>['42501','23514'].includes(error.cause?.code??error.code),'finance staff cannot forge a customer-filed dispute');
    const routed = await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const xid=(await tx.execute(sql`SELECT txid_current()::text AS xid`)).rows[0].xid;
      const nonce=crypto.randomUUID();
      const payload=`karixo-ticket-auto-assign|00000000-0000-4000-8000-000000000203|rls-chat-support|${xid}|${nonce}`;
      const signature=signRlsDatabaseAction(payload);
      return tx.execute(sql`SELECT * FROM public.karixo_rls_ticket_auto_assign(
        '00000000-0000-4000-8000-000000000203'::uuid,'rls-chat-support',${xid}::bigint,${nonce}::uuid,${signature})`);
    });
    assert.equal(routed.rows[0]?.assigned_to,'rls-chat-support','only the signed, transaction-bound server router can perform automatic ticket assignment');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const xid=(await tx.execute(sql`SELECT txid_current()::text AS xid`)).rows[0].xid;
      const nonce=crypto.randomUUID();
      return tx.execute(sql`SELECT * FROM public.karixo_rls_ticket_auto_assign(
        '00000000-0000-4000-8000-000000000203'::uuid,'rls-chat-support',${xid}::bigint,${nonce}::uuid,${'0'.repeat(64)})`);
    }),error=>(error.cause?.code??error.code)==='42501','automatic assignment rejects a forged HMAC proof');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      UPDATE public.tickets SET assigned_to='rls-chat-support',assigned_at=clock_timestamp() WHERE id='00000000-0000-4000-8000-000000000201' RETURNING id`)),
      error=>(error.cause?.code??error.code)==='42501','ticket owner cannot self-assign through a direct update');
    const financeMutation=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-finance'},tx=>tx.execute(sql`
      UPDATE public.tickets SET status='closed' WHERE id='00000000-0000-4000-8000-000000000201' RETURNING id`));
    assert.equal(financeMutation.rowCount,0,'staff without support permission cannot mutate the staff queue');
    const supportPrivateMessages=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`SELECT content FROM public.ticket_messages WHERE ticket_id='00000000-0000-4000-8000-000000000201' AND is_internal`));
    assert.equal(supportPrivateMessages.rows[0]?.content,'Internal agent note','support staff can access internal ticket notes');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.ticket_messages(ticket_id,sender_id,content,is_internal,author_role)
      VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-a','forged internal note',true,'client')`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot create internal notes');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.ticket_messages(ticket_id,sender_id,content,is_internal,author_role)
      VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-b','forged sender identity',false,'specialist')`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot forge another message sender');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-finance'},tx=>tx.execute(sql`
      INSERT INTO public.ticket_messages(ticket_id,sender_id,content,is_internal,author_role)
      VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-finance','unauthorized staff reply',false,'financial_manager')`)),
      error=>['42501','23514'].includes(error.cause?.code??error.code),'staff without support permission cannot read or write ticket content');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,visibility)
      VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-b','specialist','created','public')`)),
      error=>(error.cause?.code??error.code)==='42501','customer cannot forge a ticket history actor');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`
      UPDATE public.ticket_messages SET content='rewritten history' WHERE id='00000000-0000-4000-8000-000000000301'`)),
      error=>(error.cause?.code??error.code)==='42501','support cannot rewrite append-only conversation history');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`
      DELETE FROM public.ticket_events WHERE id='00000000-0000-4000-8000-000000000401'`)),
      error=>(error.cause?.code??error.code)==='42501','support cannot delete append-only ticket history');
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},async tx=>{
      const timestamp = (await tx.execute(sql`SELECT GREATEST(clock_timestamp(),COALESCE((SELECT last_message_at FROM public.tickets WHERE id='00000000-0000-4000-8000-000000000201'),'-infinity'::timestamptz)+interval '1 millisecond') AS at`)).rows[0].at;
      await tx.execute(sql`INSERT INTO public.ticket_messages(ticket_id,sender_id,content,is_internal,author_role,created_at)
        VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-support','agent reply',false,'support_agent',${timestamp})`);
      await tx.execute(sql`INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,from_value,to_value,visibility,created_at)
        VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-support','support_agent','reply','open','waiting_user','public',${timestamp})`);
      await tx.execute(sql`UPDATE public.tickets SET status='waiting_user',last_message_at=${timestamp},last_staff_message_at=${timestamp},
        first_response_at=${timestamp},updated_at=${timestamp} WHERE id='00000000-0000-4000-8000-000000000201'`);
    });
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      const timestamp = (await tx.execute(sql`SELECT GREATEST(clock_timestamp(),COALESCE((SELECT last_message_at FROM public.tickets WHERE id='00000000-0000-4000-8000-000000000201'),'-infinity'::timestamptz)+interval '1 millisecond') AS at`)).rows[0].at;
      await tx.execute(sql`INSERT INTO public.ticket_messages(ticket_id,sender_id,content,attachments,is_internal,author_role,created_at)
        VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-a','customer reply',jsonb_build_array(${`/api/files/${ticketAttachmentId}`}::text),false,'client',${timestamp})`);
      await tx.execute(sql`INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,from_value,to_value,visibility,created_at)
        VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-a','client','reply','waiting_user','waiting_user','public',${timestamp}),
          ('00000000-0000-4000-8000-000000000201','rls-chat-a','client','reopened','waiting_user','open','public',${timestamp})`);
      await tx.execute(sql`UPDATE public.tickets SET status='open',last_message_at=${timestamp},last_customer_message_at=${timestamp},
        updated_at=${timestamp} WHERE id='00000000-0000-4000-8000-000000000201'`);
    });
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`SELECT id FROM public.stored_files WHERE id=${ticketAttachmentId}`))).rowCount,1,
      'ticket owner can read a private file only after it is linked to a visible message');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.stored_files WHERE id=${ticketAttachmentId}`))).rowCount,0,
      'unrelated customer cannot read another ticket attachment');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},tx=>tx.execute(sql`SELECT id FROM public.stored_files WHERE id=${ticketAttachmentId}`))).rowCount,1,
      'authorized support staff can read attachments linked to the ticket');
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-support'},async tx=>{
      await tx.execute(sql`INSERT INTO public.ticket_events(ticket_id,actor_id,actor_role,type,from_value,to_value,visibility)
        VALUES ('00000000-0000-4000-8000-000000000201','rls-chat-support','support_agent','assigned',NULL,'rls-chat-support','staff'),
          ('00000000-0000-4000-8000-000000000201','rls-chat-support','support_agent','status','open','in_progress','public')`);
      await tx.execute(sql`UPDATE public.tickets SET assigned_to='rls-chat-support',assigned_at=clock_timestamp(),status='in_progress',updated_at=clock_timestamp()
        WHERE id='00000000-0000-4000-8000-000000000201'`);
    });
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-c'},tx=>tx.execute(sql`SELECT id FROM public.tickets WHERE id='00000000-0000-4000-8000-000000000201'`))).rowCount,0,
      'staff assignment does not broaden ticket visibility to unrelated customers');
    await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},async tx=>{
      await tx.execute(sql`SET LOCAL ROLE karixo_backend_api`);
      assert.equal((await tx.execute(sql`SELECT id FROM public.requests WHERE id='rls-wf-request-open'`)).rowCount,1,
        'independently selected backend role retains only the signed request owner scope');
      assert.equal((await tx.execute(sql`SELECT id FROM public.requests WHERE id='rls-wf-request-other'`)).rowCount,0,
        'backend capability membership cannot widen signed request access');
      assert.equal((await tx.execute(sql`SELECT id FROM public.tickets WHERE id='00000000-0000-4000-8000-000000000201'`)).rowCount,1,
        'backend role preserves support-ticket owner scope');
      assert.equal((await tx.execute(sql`SELECT id FROM public.ticket_messages WHERE is_internal`)).rowCount,0,
        'backend role does not expose internal support notes to a customer');
    });

    // Exercise the actual Next.js conversation and message handlers under the
    // runtime role, including session bootstrap and the real RLS pool adapter.
    const apiToken = crypto.randomBytes(32).toString('hex');
    const apiTokenB = crypto.randomBytes(32).toString('hex');
    const apiTokenSupport = crypto.randomBytes(32).toString('hex');
    const apiTokenAdmin = crypto.randomBytes(32).toString('hex');
    await admin.query(`INSERT INTO public.sessions(id,user_id,token_hash,expires_at) VALUES
      ('rls-chat-api-session','rls-chat-a',$1,clock_timestamp()+interval '1 hour'),
      ('rls-chat-api-session-b','rls-chat-b',$2,clock_timestamp()+interval '1 hour'),
      ('rls-chat-api-session-support','rls-chat-support',$3,clock_timestamp()+interval '1 hour'),
      ('rls-chat-api-session-admin','rls-chat-admin',$4,clock_timestamp()+interval '1 hour')`,
    [crypto.createHash('sha256').update(apiToken).digest('hex'), crypto.createHash('sha256').update(apiTokenB).digest('hex'),
      crypto.createHash('sha256').update(apiTokenSupport).digest('hex'), crypto.createHash('sha256').update(apiTokenAdmin).digest('hex')]);
    process.env.DATABASE_URL = runtimeUrl;
    process.env.DATABASE_SSL = 'disable';
    process.env.NODE_ENV = 'test';
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000';
    process.env.CHAT_PARTICIPANT_STATE = 'true';
    const { NextRequest } = await import('next/server');
    const { GET: listAppeals, POST: createAppeal } = await import('../../src/app/api/appeals/route.ts');
    const appealResponse=await createAppeal(new NextRequest('http://localhost/api/appeals',{
      method:'POST',headers:{cookie:`karixo_session=${apiToken}`,'content-type':'application/json'},
      body:JSON.stringify({relatedId:'rls-chat-a',relatedType:'accountRestriction',reason:'Please review the restriction on my account.',evidence:['appeal evidence']}),
    }));
    assert.equal(appealResponse.status,201,'actual appeals API inserts an owner-bound appeal under RLS');
    const appealApiId=(await appealResponse.json()).data.id;
    const duplicateAppealResponse=await createAppeal(new NextRequest('http://localhost/api/appeals',{
      method:'POST',headers:{cookie:`karixo_session=${apiToken}`,'content-type':'application/json'},
      body:JSON.stringify({relatedId:'rls-chat-a',relatedType:'accountRestriction',reason:'Please review this restriction again.',evidence:[]}),
    }));
    assert.equal(duplicateAppealResponse.status,409,'actual API returns a conflict for duplicate open appeals');
    const ownerAppeals=await listAppeals(new NextRequest('http://localhost/api/appeals',{
      headers:{cookie:`karixo_session=${apiToken}`},
    }));
    assert.ok((await ownerAppeals.json()).data.some(row=>row.id===appealApiId),'actual appeals API lists the verified owner’s appeal');
    const otherAppeals=await listAppeals(new NextRequest('http://localhost/api/appeals',{
      headers:{cookie:`karixo_session=${apiTokenB}`},
    }));
    assert.equal((await otherAppeals.json()).data.length,0,'actual appeals API cannot disclose another owner’s appeal');
    const adminAppeals=await listAppeals(new NextRequest('http://localhost/api/appeals',{
      headers:{cookie:`karixo_session=${apiTokenAdmin}`},
    }));
    assert.ok((await adminAppeals.json()).data.some(row=>row.id===appealApiId),'actual admin appeals API can review the queue');
    const { executeAgentTool } = await import('../../src/core/agent/realAiAgent.ts');
    const aiTicket = await runWithRlsUserIdentity({ kind:'user', subject:'rls-chat-a' }, () => executeAgentTool(
      'create_support_ticket',
      { subject:'AI support fixture', description:'A sufficiently detailed support request from the assistant.', category:'technical' },
      'rls-chat-a',
    ));
    assert.equal(aiTicket.status,'created','AI ticket tool uses the same authenticated ticket creation boundary');
    const aiTicketRows=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      SELECT t.id,e.type FROM public.tickets t JOIN public.ticket_events e ON e.ticket_id=t.id
      WHERE t.id=${aiTicket.ticketId} AND e.type='created'`));
    assert.equal(aiTicketRows.rowCount,1,'AI-created ticket commits its creation event');
    const { POST: createSupportTicket } = await import('../../src/app/api/tickets/route.ts');
    const ticketResponse=await createSupportTicket(new NextRequest('http://localhost/api/tickets',{
      method:'POST',headers:{cookie:`karixo_session=${apiToken}`,'content-type':'application/json'},
      body:JSON.stringify({subject:'Ticket API RLS fixture',description:'Create a support ticket through the authenticated runtime API path.',category:'technical',priority:'normal'}),
    }));
    assert.equal(ticketResponse.status,201,'real customer ticket API creates through the runtime RLS role');
    const apiTicketId=(await ticketResponse.json()).data.id;
    assert.ok(apiTicketId);
    const apiTicketLedger=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      SELECT e.id FROM public.ticket_events e JOIN public.tickets t ON t.id=e.ticket_id
      WHERE t.id=${apiTicketId} AND e.type='created' AND e.actor_id='rls-chat-a'`));
    assert.equal(apiTicketLedger.rowCount,1,'real ticket API transaction commits the owner-bound creation event');
    const { POST: customerTicketReply } = await import('../../src/app/api/tickets/[id]/route.ts');
    const customerReplyResponse=await customerTicketReply(new NextRequest(`http://localhost/api/tickets/${apiTicketId}`,{
      method:'POST',headers:{cookie:`karixo_session=${apiToken}`,'content-type':'application/json'},
      body:JSON.stringify({content:'Customer reply through the authenticated ticket route.'}),
    }),{params:Promise.resolve({id:apiTicketId})});
    assert.equal(customerReplyResponse.status,200,'customer can reply to their own auto-routed in-progress ticket');
    const ticketAfterCustomerReply=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      SELECT status FROM public.tickets WHERE id=${apiTicketId}`));
    assert.equal(ticketAfterCustomerReply.rows[0].status,'in_progress','customer reply does not disturb work already in progress');
    const { POST: staffTicketMessage } = await import('../../src/app/api/staff/tickets/[id]/messages/route.ts');
    const internalNoteResponse=await staffTicketMessage(new NextRequest(`http://localhost/api/staff/tickets/${apiTicketId}/messages`,{
      method:'POST',headers:{cookie:`karixo_session=${apiTokenSupport}`,'content-type':'application/json'},
      body:JSON.stringify({content:'Private staff note through the actual route.',internal:true}),
    }),{params:Promise.resolve({id:apiTicketId})});
    assert.equal(internalNoteResponse.status,200,'authorized staff can append an internal note through its real API route');
    const visibleMessages=await withRlsUserTransaction(database,{kind:'user',subject:'rls-chat-a'},tx=>tx.execute(sql`
      SELECT content FROM public.ticket_messages WHERE ticket_id=${apiTicketId}`));
    assert.equal(visibleMessages.rows.some(row=>row.content==='Private staff note through the actual route.'),false,
      'customer cannot read an internal note written through the staff API');
    const { POST: openConversation } = await import('../../src/app/api/chat/conversations/route.ts');
    const { GET: readMessages, PATCH: markMessagesRead, POST: sendMessage } = await import('../../src/app/api/chat/messages/route.ts');
    const cookie = `karixo_session=${apiToken}`;
    const cookieB = `karixo_session=${apiTokenB}`;
    const openResponse = await openConversation(new NextRequest('http://localhost/api/chat/conversations', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'rls-chat-request-create' }),
    }));
    assert.equal(openResponse.status, 201);
    const apiConversationId = (await openResponse.json()).data.id;
    assert.equal(apiConversationId, 'conv_rls-chat-request-create');
    const clientMessageId = crypto.randomUUID();
    const sendBody = { conversationId: apiConversationId, content: 'sent through the actual API', clientMessageId };
    const sendResponse = await sendMessage(new NextRequest('http://localhost/api/chat/messages', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(sendBody),
    }));
    assert.equal(sendResponse.status, 200);
    const sentMessage = (await sendResponse.json()).data;
    assert.equal(sentMessage.content, 'sent through the actual API');
    const retryResponse = await sendMessage(new NextRequest('http://localhost/api/chat/messages', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(sendBody),
    }));
    assert.equal(retryResponse.status, 200);
    assert.equal((await retryResponse.json()).data.id, sentMessage.id, 'message retry is idempotent');
    const { rows: [inboxRow] } = await admin.query(`SELECT id,user_id,is_read,metadata->>'messageId' AS message_id
      FROM public.notifications WHERE user_id='rls-chat-b' AND metadata->>'messageId'=$1`, [sentMessage.id]);
    assert.ok(inboxRow?.id);
    assert.equal(inboxRow.is_read, false);
    assert.equal(inboxRow.message_id, sentMessage.id);
    const notificationRowsFor = async (subject) => withRlsUserTransaction(
      database, { kind: 'user', subject }, async tx => (await tx.execute(sql`SELECT id FROM public.notifications
        WHERE id=${inboxRow.id}::uuid`)).rows);
    assert.deepEqual(await notificationRowsFor('rls-chat-b'), [{ id: inboxRow.id }]);
    assert.deepEqual(await notificationRowsFor('rls-chat-a'), [], 'notification content is recipient-only');
    const crossUserUpdate = await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, tx =>
      tx.execute(sql`UPDATE public.notifications SET is_read=true, read_at=now() WHERE id=${inboxRow.id}::uuid`));
    assert.equal(crossUserUpdate.rowCount, 0, 'another user cannot mark the notification read');
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-b' }, tx =>
      tx.execute(sql`UPDATE public.notifications SET title='tampered' WHERE id=${inboxRow.id}::uuid`)),
      error => error.cause?.code === '42501' || error.code === '42501');
    const { rows: [notificationAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.notifications','DELETE') AS runtime_delete,
      has_column_privilege('karixo_runtime','public.notifications','title','UPDATE') AS runtime_edit_title,
      has_function_privilege('karixo_runtime','public.karixo_rls_create_notification(uuid,text,public.notification_type,text,text,text,jsonb,text,uuid,bigint,text)','EXECUTE') AS runtime_create_exec`);
    assert.deepEqual(notificationAcl, { runtime_delete: false, runtime_edit_title: false, runtime_create_exec: true });
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL ROLE authenticated');
      await admin.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: 'rls-chat-b' })]);
      assert.deepEqual((await admin.query('SELECT id FROM public.notifications WHERE id=$1', [inboxRow.id])).rows,
        [{ id: inboxRow.id }], 'Realtime JWT can subscribe only to the recipient notification');
      await admin.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: 'rls-chat-a' })]);
      assert.deepEqual((await admin.query('SELECT id FROM public.notifications WHERE id=$1', [inboxRow.id])).rows, []);
    } finally { await admin.query('ROLLBACK'); }
    const supportNoticeId = crypto.randomUUID();
    const financeNoticeId = crypto.randomUUID();
    await admin.query(`INSERT INTO public.staff_notifications(id,target_role_key,category,title) VALUES
      ($1,'support_agent','fixture','support-only'),($2,'financial_manager','fixture','finance-only')`,
      [supportNoticeId, financeNoticeId]);
    const staffNotificationsFor = async subject => withRlsUserTransaction(database, { kind: 'user', subject }, async tx =>
      (await tx.execute(sql`SELECT id FROM public.staff_notifications WHERE id IN (${supportNoticeId}::uuid,${financeNoticeId}::uuid) ORDER BY id`)).rows);
    assert.deepEqual(await staffNotificationsFor('rls-chat-support'), [{ id: supportNoticeId }], 'support sees only its role channel');
    assert.deepEqual(await staffNotificationsFor('rls-chat-finance'), [{ id: financeNoticeId }], 'finance sees only its role channel');
    assert.deepEqual(await staffNotificationsFor('rls-chat-admin'),
      [{ id: [supportNoticeId, financeNoticeId].sort()[0] }, { id: [supportNoticeId, financeNoticeId].sort()[1] }],
      'super admin can see both role channels');
    const crossRoleStaffUpdate = await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-support' }, tx =>
      tx.execute(sql`UPDATE public.staff_notifications SET is_read=true WHERE id=${financeNoticeId}::uuid`));
    assert.equal(crossRoleStaffUpdate.rowCount, 0, 'staff cannot acknowledge another role channel');
    const staffUpdate = await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-support' }, tx =>
      tx.execute(sql`UPDATE public.staff_notifications SET is_read=true WHERE id=${supportNoticeId}::uuid`));
    assert.equal(staffUpdate.rowCount, 1, 'staff can acknowledge its own role channel');

    const { writeFinancialAudit } = await import('../../src/services/finance/ledger-service.ts');
    const auditEntityId = crypto.randomUUID();
    await Promise.all(Array.from({ length: 4 }, (_, i) => writeFinancialAudit({
      actorId: 'rls-chat-a', actorRole: 'client', action: 'fixture_audit_append',
      entityType: 'fixture', entityId: auditEntityId, metadata: { attempt: i },
    })));
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM public.financial_audit_logs
      WHERE entity_type='fixture' AND entity_id=$1 AND action='fixture_audit_append'`, [auditEntityId])).rows[0].n, 4,
      'signed concurrent audit appends persist independently');
    await assert.rejects(pool.query(`INSERT INTO public.financial_audit_logs(actor_id,action,entity_type)
      VALUES ('rls-chat-a','forged','fixture')`), error => error.code === '42501',
      'runtime cannot forge audit rows with direct INSERT');
    await assert.rejects(pool.query('SELECT * FROM public.financial_audit_logs WHERE entity_id=$1', [auditEntityId]),
      error => error.code === '42501', 'runtime has no audit-table read capability');
    await assert.rejects(pool.query('UPDATE public.financial_audit_logs SET action=\'rewritten\' WHERE entity_id=$1', [auditEntityId]),
      error => error.code === '42501', 'audit rows cannot be amended');
    await assert.rejects(pool.query('DELETE FROM public.financial_audit_logs WHERE entity_id=$1', [auditEntityId]),
      error => error.code === '42501', 'audit rows cannot be deleted');
    await writeFinancialAudit({ actorId: 'rls-chat-a', actorRole: 'super_admin', action: 'role_spoof',
      entityType: 'fixture', entityId: auditEntityId });
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM public.financial_audit_logs
      WHERE entity_type='fixture' AND entity_id=$1 AND action='role_spoof'`, [auditEntityId])).rows[0].n, 0,
      'signed appender checks the actor role against the live user row');

    // The isolated identity worker retains only its pre-existing billing audit lane.
    await admin.query('GRANT INSERT(actor_id,action,entity_type,entity_id,currency,amount_minor,metadata) ON public.financial_audit_logs TO karixo_identity_job');
    await admin.query('BEGIN');
    try {
      await admin.query('SET LOCAL ROLE karixo_identity_job');
      await admin.query(`INSERT INTO public.financial_audit_logs(actor_id,action,entity_type,entity_id)
        VALUES ('rls-chat-a','identity_fixture','identity_billing',$1)`, [auditEntityId]);
      await assert.rejects(admin.query(`INSERT INTO public.financial_audit_logs(actor_id,action,entity_type,entity_id)
        VALUES ('rls-chat-a','wrong_lane','fixture',$1)`, [auditEntityId]), error => error.code === '42501');
    } finally { await admin.query('ROLLBACK'); }

    const historyResponse = await readMessages(new NextRequest(`http://localhost/api/chat/messages?conversationId=${encodeURIComponent(apiConversationId)}`, {
      headers: { cookie },
    }));
    assert.equal(historyResponse.status, 200);
    assert.equal((await historyResponse.json()).data.at(-1).content, 'sent through the actual API');
    const receiptResponse = await markMessagesRead(new NextRequest('http://localhost/api/chat/messages', {
      method: 'PATCH', headers: { cookie: cookieB, 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId: apiConversationId, messageIds: [sentMessage.id] }),
    }));
    assert.equal(receiptResponse.status, 200);
    assert.deepEqual((await receiptResponse.json()).data, { updated: 1 });
    assert.equal((await admin.query('SELECT is_read FROM public.messages WHERE id=$1', [sentMessage.id])).rows[0].is_read, true);
    const { POST: updatePersonal } = await import('../../src/app/api/chat/conversations/[id]/personal/route.ts');
    const { POST: postPresence } = await import('../../src/app/api/chat/conversations/[id]/presence/route.ts');
    const chatParams = { params: Promise.resolve({ id: apiConversationId }) };
    const personal = (tokenCookie, action, extra = {}) => updatePersonal(new NextRequest('http://localhost/api/chat/conversations/personal', {
      method: 'POST', headers: { cookie: tokenCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    }), chatParams);
    assert.equal((await personal(cookie, 'share-presence', { enabled: true })).status, 200);
    assert.equal((await personal(cookieB, 'share-presence', { enabled: true })).status, 200);
    const { withChatCaller } = await import('../../src/app/api/_lib/chat-access.ts');
    const appDb = await import('../../src/db/index.ts');
    const presenceWriteProbe = await withChatCaller(new NextRequest('http://localhost/api/chat/conversations', { headers: { cookie } }), async () =>
      (await appDb.pool.query(`SELECT public.karixo_rls_chat_presence_enabled($1,$2) AS sharing,
        public.karixo_rls_chat_presence_can_write($1,$3) AS can_write`, [apiConversationId, 'rls-chat-a', 'rls-chat-api-session'])).rows[0]);
    assert.deepEqual(presenceWriteProbe, { sharing: true, can_write: true });
    const presence = (tokenCookie, typing) => postPresence(new NextRequest('http://localhost/api/chat/conversations/presence', {
      method: 'POST', headers: { cookie: tokenCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ visible: true, typing }),
    }), chatParams);
    let ownerPresence;
    try { ownerPresence = await presence(cookie, true); }
    catch (error) { throw new Error(`owner presence RLS: ${error.cause?.message ?? error.message}`, { cause: error }); }
    assert.equal(ownerPresence.status, 200);
    const ownerPresenceRefresh = await presence(cookie, false);
    assert.equal(ownerPresenceRefresh.status, 200, 'existing owner lease refresh uses the UPDATE RLS policy');
    const [concurrentPresenceA, concurrentPresenceB] = await Promise.all([presence(cookie, true), presence(cookie, false)]);
    assert.equal(concurrentPresenceA.status, 200);
    assert.equal(concurrentPresenceB.status, 200, 'pair advisory lock serializes concurrent lease refreshes');
    assert.equal((await admin.query('SELECT count(*)::int AS count FROM public.chat_presence_leases WHERE conversation_id=$1 AND session_id=$2',
      [apiConversationId, 'rls-chat-api-session'])).rows[0].count, 1);
    const peerPresence = await presence(cookieB, false);
    assert.equal(peerPresence.status, 200);
    assert.equal((await peerPresence.json()).data.online, true);
    assert.equal((await personal(cookie, 'hide-message', { messageId: sentMessage.id })).status, 200);
    const hiddenForOwner = await readMessages(new NextRequest(`http://localhost/api/chat/messages?conversationId=${encodeURIComponent(apiConversationId)}`, { headers: { cookie } }));
    assert.deepEqual((await hiddenForOwner.json()).data, []);
    const stillVisibleToPeer = await readMessages(new NextRequest(`http://localhost/api/chat/messages?conversationId=${encodeURIComponent(apiConversationId)}`, { headers: { cookie: cookieB } }));
    assert.equal((await stillVisibleToPeer.json()).data[0].content, 'sent through the actual API');

    // The real upload reservation table is owner-bound, not merely protected by
    // the outer file-upload route. Cross-user reads/writes must remain isolated.
    const reservationKey = `chat/${crypto.randomBytes(16).toString('hex')}.png`;
    await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx => {
      await tx.execute(sql`INSERT INTO public.chat_upload_reservations(object_key,owner_user_id,byte_size)
        VALUES (${reservationKey},'rls-chat-a',4096)`);
    });
    const otherOwnerReservation = await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-b' }, async tx =>
      (await tx.execute(sql`SELECT object_key FROM public.chat_upload_reservations WHERE object_key=${reservationKey}`)).rows);
    assert.deepEqual(otherOwnerReservation, []);
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-b' }, async tx =>
      tx.execute(sql`INSERT INTO public.chat_upload_reservations(object_key,owner_user_id,byte_size)
        VALUES (${`chat/${crypto.randomBytes(16).toString('hex')}.png`},'rls-chat-a',4096)`)));
    await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx => {
      await tx.execute(sql`DELETE FROM public.chat_upload_reservations WHERE object_key=${reservationKey}`);
    });

    const messagesFor = async (subject, conversationId) => runWithRlsUserIdentity({ kind: 'user', subject }, async () =>
      (await pool.query('SELECT content FROM public.messages WHERE conversation_id=$1 ORDER BY content', [conversationId])).rows);
    assert.deepEqual(await messagesFor('rls-chat-a','rls-chat-conv-a'), [{ content: 'A private message' }]);
    assert.deepEqual(await messagesFor('rls-chat-a','rls-chat-conv-c'), []);
    assert.deepEqual(await messagesFor('rls-chat-c','rls-chat-conv-a'), []);
    assert.deepEqual(await messagesFor('rls-chat-c','rls-chat-conv-c'), [{ content: 'C private message' }]);
    const [parallelChatA, parallelChatC] = await Promise.all([
      messagesFor('rls-chat-a','rls-chat-conv-a'), messagesFor('rls-chat-c','rls-chat-conv-c'),
    ]);
    assert.deepEqual(parallelChatA, [{ content: 'A private message' }]);
    assert.deepEqual(parallelChatC, [{ content: 'C private message' }]);
    const [transactionChatA, transactionChatC] = await Promise.all([
      withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx => {
        await tx.execute(sql`SELECT pg_sleep(0.03)`);
        return (await tx.execute(sql`SELECT content FROM public.messages WHERE conversation_id='rls-chat-conv-a' ORDER BY content`)).rows;
      }),
      withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-c' }, async tx => {
        await tx.execute(sql`SELECT pg_sleep(0.03)`);
        return (await tx.execute(sql`SELECT content FROM public.messages WHERE conversation_id='rls-chat-conv-c' ORDER BY content`)).rows;
      }),
    ]);
    assert.deepEqual(transactionChatA, [{ content: 'A private message' }]);
    assert.deepEqual(transactionChatC, [{ content: 'C private message' }]);

    const createdConversation = await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx => {
      try {
        await tx.execute(sql`INSERT INTO public.conversations(id,request_id,customer_id,specialist_id,status,participant_ids)
          VALUES ('rls-chat-created','rls-chat-request-probe','rls-chat-a','rls-chat-specialist-b','active','["rls-chat-a","rls-chat-b"]'::jsonb)`);
        const visibility = await tx.execute(sql`SELECT public.karixo_rls_chat_is_participant('rls-chat-created') AS participant,
          public.karixo_rls_chat_can_read('rls-chat-created') AS can_read`);
        assert.deepEqual(visibility.rows, [{ participant: true, can_read: true }]);
        assert.deepEqual((await tx.execute(sql`SELECT id FROM public.conversations WHERE id='rls-chat-created'`)).rows,
          [{ id: 'rls-chat-created' }]);
        const inserted = await tx.execute(sql`INSERT INTO public.messages(conversation_id,sender_id,content)
          VALUES ('rls-chat-created','rls-chat-a','sent through actual RLS') RETURNING id`);
        await tx.execute(sql`UPDATE public.conversations SET last_message_preview='sent through actual RLS', last_message_at=clock_timestamp()
          WHERE id='rls-chat-created'`);
        return inserted.rows[0].id;
      } catch (error) { throw new Error(`actual chat RLS: ${error.cause?.message ?? error.message}`, { cause: error }); }
    });
    assert.ok(createdConversation);
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-c' }, async tx =>
      tx.execute(sql`INSERT INTO public.conversations(id,request_id,customer_id,specialist_id,status)
        VALUES ('rls-chat-forged','rls-chat-request-a','rls-chat-a','rls-chat-specialist-b','active')`)));
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx =>
      tx.execute(sql`INSERT INTO public.messages(conversation_id,sender_id,content)
        VALUES ('rls-chat-conv-c','rls-chat-a','cross-thread attempt')`)));
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx =>
      tx.execute(sql`INSERT INTO public.messages(conversation_id,sender_id,content,is_read,read_at)
        VALUES ('rls-chat-conv-a','rls-chat-a','forged read state',true,clock_timestamp())`)));
    await assert.rejects(runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-a' }, async () =>
      pool.query("DELETE FROM public.messages WHERE id='00000000-0000-4000-8000-000000000101'")), /permission denied/i);
    assert.deepEqual(await runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-a' }, async () =>
      (await pool.query(`SELECT id FROM public.conversations WHERE id IN ('rls-chat-conv-a','rls-chat-conv-c') ORDER BY id`)).rows),
    [{ id: 'rls-chat-conv-a' }]);
    assert.deepEqual(await runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-support' }, async () =>
      (await pool.query(`SELECT id FROM public.conversations WHERE id IN ('rls-chat-conv-a','rls-chat-conv-c') ORDER BY id`)).rows),
    [{ id: 'rls-chat-conv-a' }, { id: 'rls-chat-conv-c' }]);
    assert.deepEqual(await runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-finance' }, async () =>
      (await pool.query(`SELECT id FROM public.conversations WHERE id IN ('rls-chat-conv-a','rls-chat-conv-c') ORDER BY id`)).rows), []);
    await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx => {
      await tx.execute(sql`INSERT INTO public.chat_security_logs(conversation_id,sender_id,message_content,detected_type,detected_value)
        VALUES ('rls-chat-conv-a','rls-chat-a','[redacted]','phone',NULL)`);
    });
    const staffChatLogCount = await runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-support' }, async () =>
      (await pool.query("SELECT count(*)::int AS count FROM public.chat_security_logs WHERE conversation_id='rls-chat-conv-a'")).rows[0].count);
    assert.equal(staffChatLogCount, 1);
    const financeChatLogCount = await runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-finance' }, async () =>
      (await pool.query("SELECT count(*)::int AS count FROM public.chat_security_logs")).rows[0].count);
    assert.equal(financeChatLogCount, 0);
    await assert.rejects(withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-a' }, async tx =>
      tx.execute(sql`INSERT INTO public.chat_security_logs(conversation_id,sender_id,message_content,detected_type,detected_value)
        VALUES ('rls-chat-conv-a','rls-chat-a','raw message text','phone',NULL)`)));
    await withRlsUserTransaction(database, { kind: 'user', subject: 'rls-chat-b' }, async tx => {
      await tx.execute(sql`UPDATE public.messages SET is_read=true, read_at=clock_timestamp()
        WHERE id='00000000-0000-4000-8000-000000000101'`);
    });
    assert.equal((await admin.query("SELECT is_read FROM public.messages WHERE id='00000000-0000-4000-8000-000000000101'" )).rows[0].is_read, true);
    await assert.rejects(runWithRlsUserIdentity({ kind: 'user', subject: 'rls-chat-support' }, async () =>
      pool.query(`INSERT INTO public.messages(conversation_id,sender_id,content) VALUES ('rls-chat-conv-a','rls-chat-support','staff write denied')`)));
    await admin.query("DELETE FROM public.conversations WHERE customer_id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.appeals WHERE user_id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.tickets WHERE user_id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.bookings WHERE id LIKE 'rls-wf-booking-%'");
    await admin.query("DELETE FROM public.offers WHERE id LIKE 'rls-wf-offer-%'");
    await admin.query("DELETE FROM public.disputes WHERE request_id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.requests WHERE id LIKE 'rls-wf-request-%'");
    await admin.query("DELETE FROM public.requests WHERE id IN ('rls-chat-request-a','rls-chat-request-create','rls-chat-request-probe')");
    await admin.query("DELETE FROM public.customer_booking_stats WHERE user_id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.services WHERE id='rls-chat-service'");
    await admin.query("DELETE FROM public.users WHERE id LIKE 'rls-chat-%'");
    await admin.query("DELETE FROM public.categories WHERE id='rls-chat-category'");

    await admin.query('DROP TABLE IF EXISTS public.rls_identity_fixture');
    await admin.query(`CREATE TABLE public.rls_identity_fixture(id text PRIMARY KEY, owner_id text NOT NULL, payload text NOT NULL);
      ALTER TABLE public.rls_identity_fixture ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.rls_identity_fixture FORCE ROW LEVEL SECURITY;
      CREATE POLICY rls_identity_fixture_owner ON public.rls_identity_fixture TO karixo_runtime
        USING (owner_id = public.karixo_rls_user_id())
        WITH CHECK (owner_id = public.karixo_rls_user_id());
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.rls_identity_fixture TO karixo_runtime;
      INSERT INTO public.rls_identity_fixture VALUES ('a-1','user-a','A secret'),('b-1','user-b','B secret')`);

    // Exercise both automatic pooled-query binding and the explicit Drizzle
    // transaction boundary. A global-pool query inside the async user scope is
    // independently bound; outside that scope it fails closed.
    const helperResult = await withRlsUserTransaction(database, { kind: 'user', subject: 'user-a' }, async tx => {
      const scoped = (await tx.execute(sql`SELECT id,payload FROM public.rls_identity_fixture ORDER BY id`)).rows;
      const poolScoped = (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows;
      await assert.rejects(
        runWithRlsUserIdentity({ kind: 'user', subject: 'user-b' }, () => tx.execute(sql`SELECT id FROM public.rls_identity_fixture`)),
        error => {
          let current = error;
          while (current) {
            if (String(current.message).includes('RLS_TRANSACTION_IDENTITY_MISMATCH')) return true;
            current = current.cause;
          }
          return false;
        },
      );
      return { scoped, poolScoped };
    });
    assert.deepEqual(helperResult, {
      scoped: [{ id: 'a-1', payload: 'A secret' }],
      poolScoped: [{ id: 'a-1' }],
    });
    assert.deepEqual((await pool.query('SELECT id FROM public.rls_identity_fixture')).rows, []);
    const scopeA = await runWithRlsUserIdentity({ kind: 'user', subject: 'user-a' }, async () =>
      (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows);
    const scopeB = await runWithRlsUserIdentity({ kind: 'user', subject: 'user-b' }, async () =>
      (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows);
    assert.deepEqual(scopeA, [{ id: 'a-1' }]);
    assert.deepEqual(scopeB, [{ id: 'b-1' }]);
    const entered = await runWithRlsUserIdentity({ kind: 'user', subject: 'user-a' }, async () => {
      enterRlsUserIdentity({ kind: 'user', subject: 'user-b' });
      return (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows;
    });
    assert.deepEqual(entered, [{ id: 'b-1' }]);
    const [parallelA, parallelB] = await Promise.all([
      runWithRlsUserIdentity({ kind: 'user', subject: 'user-a' }, async () =>
        (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows),
      runWithRlsUserIdentity({ kind: 'user', subject: 'user-b' }, async () =>
        (await pool.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows),
    ]);
    assert.deepEqual(parallelA, [{ id: 'a-1' }]);
    assert.deepEqual(parallelB, [{ id: 'b-1' }]);
    const proof = signRlsUserIdentity({ kind: 'user', subject: 'user-a' }, '123456');
    assert.equal(proof.signature, signature('user-a', proof.issuedAt, proof.nonce, '123456'));
    assert.throws(() => signRlsUserIdentity({ kind: 'user', subject: 'user-a|user-b' }, '123456'), /Invalid RLS identity/i);

    // Client-controlled custom GUC is not evidence of identity.
    await runtime.query('BEGIN');
    await runtime.query("SELECT set_config('karixo.rls_identity','user-b|9999999999|00000000-0000-0000-0000-000000000000|1|" + '0'.repeat(64) + "',true)");
    assert.deepEqual((await runtime.query('SELECT id FROM public.rls_identity_fixture')).rows, []);
    await runtime.query('ROLLBACK');

    // The SECURITY DEFINER setter checks the HMAC and active xid; policies
    // independently verify the signed context on every access.
    await runtime.query('BEGIN');
    const { rows: [{ xid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    const issued = Math.floor(Date.now() / 1000);
    const nonce = crypto.randomUUID();
    await runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      ['user-a', issued, nonce, xid, signature('user-a', issued, nonce, xid)]);
    assert.deepEqual((await runtime.query('SELECT id,payload FROM public.rls_identity_fixture ORDER BY id')).rows,
      [{ id: 'a-1', payload: 'A secret' }]);
    assert.equal((await runtime.query("UPDATE public.rls_identity_fixture SET payload='tampered' WHERE id='b-1' RETURNING id")).rowCount, 0);
    await assert.rejects(runtime.query("INSERT INTO public.rls_identity_fixture VALUES ('forged','user-b','forged')"), /row-level security/i);
    await runtime.query('COMMIT');

    // A transaction's valid proof cannot be replayed after the transaction id changes.
    await runtime.query('BEGIN');
    await runtime.query("SELECT set_config('karixo.rls_identity',$1,true)",
      [`user-a|${issued}|${nonce}|${xid}|${signature('user-a', issued, nonce, xid)}`]);
    assert.deepEqual((await runtime.query('SELECT id FROM public.rls_identity_fixture')).rows, []);
    await runtime.query('COMMIT');

    // Same physical client reused for another transaction has no prior identity.
    await runtime.query('BEGIN');
    assert.deepEqual((await runtime.query('SELECT id FROM public.rls_identity_fixture')).rows, []);
    await runtime.query('ROLLBACK');

    // Concurrent pooled sessions carry independent user contexts.
    async function readAs(client, subject) {
      await client.query('BEGIN');
      try {
        const { rows: [{ xid: txid }] } = await client.query('SELECT txid_current()::text AS xid');
        const ts = Math.floor(Date.now() / 1000);
        const n = crypto.randomUUID();
        await client.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
          [subject, ts, n, txid, signature(subject, ts, n, txid)]);
        return (await client.query('SELECT id FROM public.rls_identity_fixture ORDER BY id')).rows.map(r => r.id);
      } finally { await client.query('ROLLBACK'); }
    }
    const [aRows, bRows] = await Promise.all([readAs(runtime, 'user-a'), readAs(otherRuntime, 'user-b')]);
    assert.deepEqual(aRows, ['a-1']);
    assert.deepEqual(bRows, ['b-1']);

    // Stale, wrong-xid, and wrong-signature proofs are rejected by the setter.
    await runtime.query('BEGIN');
    const { rows: [{ xid: finalXid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    const badNonce = crypto.randomUUID();
    await assert.rejects(runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      ['user-a', issued - 120, badNonce, finalXid, signature('user-a', issued - 120, badNonce, finalXid)]), /invalid or stale/i);
    await runtime.query('ROLLBACK');
    await runtime.query('BEGIN');
    const { rows: [{ xid: badSigXid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    await assert.rejects(runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      ['user-a', issued, badNonce, badSigXid, '0'.repeat(64)]), /invalid transaction-bound/i);
    await runtime.query('ROLLBACK');
    await runtime.query('BEGIN');
    await assert.rejects(runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      [null, null, null, null, null]), error => error.code === '42501', 'NULL identity fields fail closed');
    await runtime.query('ROLLBACK');

    // A cryptographically valid proof is single-transaction by xid, not merely
    // a valid GUC string: replaying it through the setter in a later txn fails.
    await runtime.query('BEGIN');
    const { rows: [{ xid: replayXid }] } = await runtime.query('SELECT txid_current()::text AS xid');
    const replayAt = Math.floor(Date.now() / 1000), replayNonce = crypto.randomUUID();
    const replaySignature = signature('user-a', replayAt, replayNonce, replayXid);
    await runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      ['user-a', replayAt, replayNonce, replayXid, replaySignature]);
    await runtime.query('COMMIT');
    await runtime.query('BEGIN');
    await assert.rejects(runtime.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
      ['user-a', replayAt, replayNonce, replayXid, replaySignature]), error => error.code === '42501',
      'proof replay in a different transaction is rejected despite a valid HMAC');
    await runtime.query('ROLLBACK');

    // Worker retention receives no notification-table access; concurrent
    // retries use the single bounded SECURITY DEFINER operation only.
    await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='karixo_worker') THEN
      CREATE ROLE karixo_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$`);
    await admin.query('GRANT EXECUTE ON FUNCTION public.karixo_rls_prune_read_notifications(integer) TO karixo_worker');
    const { rows: [workerAcl] } = await admin.query(`SELECT
      has_table_privilege('karixo_worker','public.notifications','SELECT') AS can_select,
      has_table_privilege('karixo_worker','public.notifications','DELETE') AS can_delete,
      has_function_privilege('karixo_worker','public.karixo_rls_prune_read_notifications(integer)','EXECUTE') AS can_prune`);
    assert.deepEqual(workerAcl, { can_select: false, can_delete: false, can_prune: true });
    await admin.query("INSERT INTO public.users(id,phone,role,is_active) VALUES ('rls-notification-cleanup','09990000999','client',true)");
    const staleIds = Array.from({ length: 6 }, () => crypto.randomUUID());
    const unreadStaleId = crypto.randomUUID();
    for (const id of staleIds) await admin.query(`INSERT INTO public.notifications
      (id,user_id,type,title,is_read,read_at,created_at) VALUES ($1,'rls-notification-cleanup','info','expired fixture',true,
      clock_timestamp()-interval '91 days',clock_timestamp()-interval '91 days')`, [id]);
    await admin.query(`INSERT INTO public.notifications
      (id,user_id,type,title,is_read,created_at) VALUES ($1,'rls-notification-cleanup','info','unread fixture',false,
      clock_timestamp()-interval '91 days')`, [unreadStaleId]);
    const workers = [new pg.Client(adminUrl), new pg.Client(adminUrl)];
    await Promise.all(workers.map(client => client.connect()));
    try {
      const prune = async client => {
        await client.query('BEGIN');
        try {
          await client.query('SET LOCAL ROLE karixo_worker');
          const { rows: [row] } = await client.query('SELECT public.karixo_rls_prune_read_notifications(2) AS deleted');
          await client.query('COMMIT');
          return row.deleted;
        } catch (error) { await client.query('ROLLBACK'); throw error; }
      };
      const concurrent = await Promise.all(workers.map(prune));
      assert.equal(concurrent.reduce((sum, value) => sum + value, 0), 4);
      assert.equal((await prune(workers[0])), 2);
      assert.equal((await prune(workers[0])), 0, 'replayed cleanup is idempotent');
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.notifications WHERE id=ANY($1::uuid[])', [staleIds])).rows[0].n, 0);
      assert.equal((await admin.query('SELECT count(*)::int AS n FROM public.notifications WHERE id=$1', [unreadStaleId])).rows[0].n, 1,
        'cleanup never deletes unread notification rows');
      await admin.query("DELETE FROM public.users WHERE id='rls-notification-cleanup'");
    } finally { await Promise.all(workers.map(client => client.end())); }

    // Calendar and service configuration are public only for enabled,
    // marketplace-visible specialists; hidden/disabled rows and every write
    // remain bound to the specialist's signed identity.
    const scheduleOwner = `rls-calendar-owner-${crypto.randomUUID()}`;
    const scheduleHidden = `rls-calendar-hidden-${crypto.randomUUID()}`;
    const scheduleClient = `rls-calendar-client-${crypto.randomUUID()}`;
    const scheduleOtherClient = `rls-calendar-client-${crypto.randomUUID()}`;
    const raceClientCreate = `rls-booking-race-client-${crypto.randomUUID()}`;
    const raceClientDelete = `rls-booking-race-client-${crypto.randomUUID()}`;
    const raceClientSettlement = `rls-booking-race-client-${crypto.randomUUID()}`;
    const scheduleOwnerProfile = `rls-calendar-profile-${crypto.randomUUID()}`;
    const scheduleHiddenProfile = `rls-calendar-profile-${crypto.randomUUID()}`;
    const scheduleClientProfile = `rls-calendar-client-profile-${crypto.randomUUID()}`;
    const scheduleOtherClientProfile = `rls-calendar-client-profile-${crypto.randomUUID()}`;
    const raceClientCreateProfile = `rls-booking-race-profile-${crypto.randomUUID()}`;
    const raceClientDeleteProfile = `rls-booking-race-profile-${crypto.randomUUID()}`;
    const raceClientSettlementProfile = `rls-booking-race-profile-${crypto.randomUUID()}`;
    const raceSettlementBooking = `bk_rls_${crypto.randomUUID()}`;
    const scheduleCategory = `rls-calendar-category-${crypto.randomUUID()}`;
    const scheduleService = `rls-calendar-service-${crypto.randomUUID()}`;
    const scheduleWriteService = `rls-calendar-write-service-${crypto.randomUUID()}`;
    const scheduleBooking = `bk_rls_${crypto.randomUUID()}`;
    const scheduleOtherBooking = `bk_rls_${crypto.randomUUID()}`;
    const scheduleCreatedBooking = `bk_rls_${crypto.randomUUID()}`;
    const scheduleAutoReleaseBooking = `bk_rls_${crypto.randomUUID()}`;
    const slotLeaseOther = crypto.randomUUID();
    const slotLeaseExpired = crypto.randomUUID();
    await admin.query(`INSERT INTO public.users(id,phone,role,is_active) VALUES
      ($1,'09990000971','specialist',true),($2,'09990000972','specialist',true),
      ($3,'09990000973','client',true),($4,'09990000974','client',true),
      ($5,'09990000975','client',true),($6,'09990000976','client',true),($7,'09990000977','client',true)`,
      [scheduleOwner,scheduleHidden,scheduleClient,scheduleOtherClient,raceClientCreate,raceClientDelete,raceClientSettlement]);
    await admin.query(`INSERT INTO public.specialist_profiles(id,user_id,verification_status,is_available) VALUES
      ($1,$2,'approved',true),($3,$4,'approved',false)`,
      [scheduleOwnerProfile,scheduleOwner,scheduleHiddenProfile,scheduleHidden]);
    await admin.query(`INSERT INTO public.client_profiles(id,user_id) VALUES
      ($1,$2),($3,$4),($5,$6),($7,$8),($9,$10)`,
      [scheduleClientProfile,scheduleClient,scheduleOtherClientProfile,scheduleOtherClient,
        raceClientCreateProfile,raceClientCreate,raceClientDeleteProfile,raceClientDelete,
        raceClientSettlementProfile,raceClientSettlement]);
    await admin.query(`INSERT INTO public.categories(id,name,slug) VALUES ($1,'RLS calendar fixture',$2)`,
      [scheduleCategory, scheduleCategory]);
    await admin.query(`INSERT INTO public.services(id,category_id,name,slug,min_price) VALUES
      ($1,$2,'RLS calendar service',$3,100),($4,$2,'RLS service-write fixture',$5,100)`,
      [scheduleService, scheduleCategory, scheduleService, scheduleWriteService, scheduleWriteService]);
    await admin.query(`INSERT INTO public.booking_settings(specialist_id,is_booking_enabled) VALUES ($1,true),($2,false)`,
      [scheduleOwnerProfile,scheduleHiddenProfile]);
    await admin.query(`INSERT INTO public.availability_rules(specialist_id,day_of_week,start_time,end_time) VALUES
      ($1,'monday','09:00','10:00'),($2,'monday','10:00','11:00')`, [scheduleOwnerProfile,scheduleHiddenProfile]);
    await admin.query(`INSERT INTO public.service_booking_configs(specialist_id,service_id,is_active) VALUES
      ($1,$3,true),($2,$3,false)`, [scheduleOwnerProfile,scheduleHiddenProfile,scheduleService]);
    await admin.query(`INSERT INTO public.specialist_services(specialist_id,service_id,is_active) VALUES
      ($1,$3,true),($2,$3,false)`, [scheduleOwnerProfile,scheduleHiddenProfile,scheduleService]);
    await admin.query(`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,price)
      VALUES ($1,$2,$3,$4,$5,current_date+10,'10:00','11:00','confirmed',100),
        ($6,$7,$8,$9,$5,current_date+11,'10:00','11:00','confirmed',100)`,
      [scheduleBooking,scheduleOwnerProfile,scheduleClientProfile,scheduleClient,scheduleService,
        scheduleOtherBooking,scheduleHiddenProfile,scheduleOtherClientProfile,scheduleOtherClient]);
    await admin.query(`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,price)
      VALUES ($1,$2,$3,$4,$5,current_date+17,'15:00','16:00','customer_confirmed',100)`,
      [raceSettlementBooking,scheduleOwnerProfile,raceClientSettlementProfile,raceClientSettlement,scheduleService]);
    const sensitiveBookingAcl=(await admin.query(`SELECT
      has_column_privilege('karixo_runtime','public.bookings','risk_level','SELECT') AS runtime_risk_level,
      has_column_privilege('karixo_runtime','public.bookings','risk_score','SELECT') AS runtime_risk_score,
      has_column_privilege('karixo_runtime','public.bookings','risk_reasons','SELECT') AS runtime_risk_reasons,
      has_column_privilege('karixo_backend_api','public.bookings','risk_reasons','SELECT') AS backend_risk_reasons,
      has_column_privilege('karixo_backend_api','public.bookings','payment_id','SELECT') AS backend_payment_ref,
      has_column_privilege('karixo_backend_api','public.bookings','request_id','SELECT') AS backend_request_ref,
      has_column_privilege('karixo_backend_api','public.booking_events','metadata','SELECT') AS backend_event_metadata,
      has_column_privilege('karixo_runtime','public.bookings','payment_id','SELECT') AS runtime_payment_ref,
      has_column_privilege('karixo_runtime','public.bookings','request_id','SELECT') AS runtime_request_ref,
      has_column_privilege('karixo_runtime','public.bookings','commission_amount','SELECT') AS runtime_financial,
      has_column_privilege('karixo_runtime','public.bookings','is_paid','SELECT') AS runtime_paid_flag,
      has_column_privilege('karixo_runtime','public.bookings','check_in_location','SELECT') AS runtime_location,
      has_column_privilege('karixo_runtime','public.bookings','qr_code','SELECT') AS runtime_qr,
      has_column_privilege('karixo_runtime','public.booking_events','metadata','SELECT') AS runtime_event_metadata,
      has_column_privilege('karixo_worker','public.bookings','id','SELECT') AS worker_id,
      has_column_privilege('karixo_worker','public.bookings','status','SELECT') AS worker_status,
      has_column_privilege('karixo_worker','public.bookings','risk_reasons','SELECT') AS worker_risk`)).rows[0];
    assert.deepEqual(sensitiveBookingAcl,{runtime_risk_level:false,runtime_risk_score:false,runtime_risk_reasons:false,
      backend_risk_reasons:false,backend_payment_ref:false,backend_request_ref:false,backend_event_metadata:false,
      runtime_payment_ref:false,runtime_request_ref:false,runtime_financial:false,runtime_paid_flag:false,
      runtime_location:false,runtime_qr:false,runtime_event_metadata:false,worker_id:true,worker_status:true,worker_risk:false},
      'runtime and worker column grants exclude risk/payload data while the worker retains only its documented lookup fields');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      SELECT risk_score FROM public.bookings WHERE id=${scheduleBooking}`)),
      error=>(error.cause?.code??error.code)==='42501','signed participants cannot query internal booking risk columns directly');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      SELECT metadata FROM public.booking_events WHERE booking_id=${scheduleBooking}`)),
      error=>(error.cause?.code??error.code)==='42501','signed participants cannot query event payloads containing historical risk/IP/check-in data');
    assert.equal((await runtime.query(`SELECT id FROM public.bookings WHERE id=$1`,[scheduleBooking])).rowCount,0,
      'runtime without a signed user identity sees no booking rows');

    const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
    const pause=()=>new Promise(resolve=>setTimeout(resolve,100));
    const withRuntimeIdentity=async(client,subject,work)=>{
      await client.query('BEGIN');
      try {
        const xid=(await client.query('SELECT txid_current()::text AS xid')).rows[0].xid;
        const nonce=crypto.randomUUID(),issued=Math.floor(Date.now()/1000),sig=signature(subject,issued,nonce,xid);
        await client.query('SELECT public.karixo_rls_set_user_identity($1,$2,$3::uuid,$4::bigint,$5)',
          [subject,issued,nonce,xid,sig]);
        const result=await work(client);
        await client.query('COMMIT');
        return result;
      } catch(error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
    };
    const createValidBookingRaw=async(client,userId,clientId,bookingId,dateOffset)=>{
      await client.query(`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,
        status,booking_type,booking_mode,service_category,price,deposit_amount,remaining_amount,is_deposit_required,
        risk_level,risk_score,risk_reasons)
        VALUES ($1,$2,$3,$4,$5,current_date+$6::integer,'15:00','16:00','confirmed','direct','direct_booking','appointment',
          100,0,100,false,'LOW',10,'[]'::jsonb)`,
        [bookingId,scheduleOwnerProfile,clientId,userId,scheduleService,dateOffset]);
      const event=(await client.query(`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES ($1,$2,'client',NULL,'confirmed','request') RETURNING id`,[bookingId,userId])).rows[0];
      await client.query('SELECT public.karixo_rls_apply_booking_stats_event($1::uuid)',[event.id]);
      await client.query(`INSERT INTO public.booking_risk_assessments(booking_id,specialist_id,client_id,
        customer_risk_score,specialist_risk_score,overall_risk_level,customer_reasons,specialist_reasons,action_taken)
        VALUES ($1,$2,$3,10,5,'LOW','[]'::jsonb,'[]'::jsonb,'allow')`,
        [bookingId,scheduleOwnerProfile,clientId]);
    };
    const activeBookingFor=async(client,userId)=>(await client.query(`SELECT id FROM public.bookings WHERE user_id=$1
      AND status IN ('pending','confirmed','payment_pending','paid','in_progress','waiting_confirmation','customer_confirmed','waiting_settlement','disputed') LIMIT 1`,[userId])).rowCount>0;

    // Deletion obtains the owner row first: a concurrent booking INSERT must
    // wait on its FOR KEY SHARE check, then fail after the account is inactive.
    const deleteLock=deferred(),releaseDelete=deferred(),insertAttempt=deferred();
    const deleteFirst=withRuntimeIdentity(runtime,raceClientDelete,async client=>{
      await client.query('SELECT id FROM public.users WHERE id=$1 FOR UPDATE',[raceClientDelete]);
      deleteLock.resolve(); await releaseDelete.promise;
      if(await activeBookingFor(client,raceClientDelete)) return {deleted:false,active:true};
      await client.query('UPDATE public.users SET is_active=false,deleted_at=clock_timestamp() WHERE id=$1',[raceClientDelete]);
      return {deleted:true,active:false};
    });
    await deleteLock.promise;
    let insertFirstFinished=false,insertFirstResult;
    const insertAfterDelete=withRuntimeIdentity(otherRuntime,raceClientDelete,async client=>{
      insertAttempt.resolve(); await createValidBookingRaw(client,raceClientDelete,raceClientDeleteProfile,`bk_rls_${crypto.randomUUID()}`,18);
    }).then(()=>({ok:true}),error=>({ok:false,code:error.code,message:error.message})).then(result=>{insertFirstFinished=true;insertFirstResult=result;return result;});
    await insertAttempt.promise; await pause();
    assert.equal(insertFirstFinished,false,`booking insert waits behind account deletion row lock: ${JSON.stringify(insertFirstResult)}`);
    releaseDelete.resolve();
    const deleteFirstResult=await deleteFirst; const rejectedConcurrentInsert=await insertAfterDelete;
    assert.deepEqual(deleteFirstResult,{deleted:true,active:false});
    assert.equal(rejectedConcurrentInsert.ok,false,'account deletion wins and concurrent booking cannot commit');
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM public.bookings WHERE user_id=$1`,[raceClientDelete])).rows[0].n,0,
      'no orphan/residual booking exists after deletion wins the race');

    // Booking INSERT obtains FOR KEY SHARE first. Deletion must wait, then see
    // the newly committed active booking and preserve the account and booking.
    const createLock=deferred(),releaseCreate=deferred(),deleteAttempt=deferred();
    const createFirst=withRuntimeIdentity(runtime,raceClientCreate,async client=>{
      await createValidBookingRaw(client,raceClientCreate,raceClientCreateProfile,`bk_rls_${crypto.randomUUID()}`,19);
      createLock.resolve(); await releaseCreate.promise;
    });
    await createLock.promise;
    let deleteAfterCreateFinished=false;
    const deleteAfterCreate=withRuntimeIdentity(otherRuntime,raceClientCreate,async client=>{
      deleteAttempt.resolve();
      await client.query('SELECT id FROM public.users WHERE id=$1 FOR UPDATE',[raceClientCreate]);
      if(await activeBookingFor(client,raceClientCreate)) return {deleted:false,active:true};
      await client.query('UPDATE public.users SET is_active=false,deleted_at=clock_timestamp() WHERE id=$1',[raceClientCreate]);
      return {deleted:true,active:false};
    }).then(result=>{deleteAfterCreateFinished=true;return result;});
    await deleteAttempt.promise; await pause();
    assert.equal(deleteAfterCreateFinished,false,'account deletion waits behind in-flight booking transaction');
    releaseCreate.resolve(); await createFirst;
    assert.deepEqual(await deleteAfterCreate,{deleted:false,active:true},
      'deletion rechecks and refuses after a concurrently committed active booking');
    assert.equal((await admin.query(`SELECT is_active,deleted_at FROM public.users WHERE id=$1`,[raceClientCreate])).rows[0].is_active,true);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM public.bookings WHERE user_id=$1`,[raceClientCreate])).rows[0].n,1);

    // The same owner-row lock on UPDATE protects a transition into the
    // settlement lifecycle from racing an account deletion.
    const settlementLock=deferred(),releaseSettlement=deferred(),deleteSettlementAttempt=deferred();
    const requestSettlement=withRuntimeIdentity(runtime,scheduleOwner,async client=>{
      await client.query(`UPDATE public.bookings SET status='waiting_settlement',updated_at=clock_timestamp()
        WHERE id=$1 AND status='customer_confirmed'`,[raceSettlementBooking]);
      const event=(await client.query(`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES ($1,$2,'specialist','customer_confirmed','waiting_settlement','request_settlement') RETURNING id`,
        [raceSettlementBooking,scheduleOwner])).rows[0];
      await client.query('SELECT public.karixo_rls_apply_booking_stats_event($1::uuid)',[event.id]);
      settlementLock.resolve(); await releaseSettlement.promise;
    });
    await settlementLock.promise;
    let deleteSettlementFinished=false;
    const deleteDuringSettlement=withRuntimeIdentity(otherRuntime,raceClientSettlement,async client=>{
      deleteSettlementAttempt.resolve();
      await client.query('SELECT id FROM public.users WHERE id=$1 FOR UPDATE',[raceClientSettlement]);
      if(await activeBookingFor(client,raceClientSettlement)) return {deleted:false,active:true};
      await client.query('UPDATE public.users SET is_active=false,deleted_at=clock_timestamp() WHERE id=$1',[raceClientSettlement]);
      return {deleted:true,active:false};
    }).then(result=>{deleteSettlementFinished=true;return result;});
    await deleteSettlementAttempt.promise; await pause();
    assert.equal(deleteSettlementFinished,false,'account deletion waits on a booking entering settlement');
    releaseSettlement.resolve(); await requestSettlement;
    assert.deepEqual(await deleteDuringSettlement,{deleted:false,active:true});
    assert.equal((await admin.query(`SELECT status FROM public.bookings WHERE id=$1`,[raceSettlementBooking])).rows[0].status,'waiting_settlement');
    assert.equal((await admin.query(`SELECT is_active FROM public.users WHERE id=$1`,[raceClientSettlement])).rows[0].is_active,true);
    const occupiedDate=(await admin.query(`SELECT (current_date+10)::text AS date`)).rows[0].date;
    const publicOccupied=await runtime.query(`SELECT booking_date,start_time,end_time
      FROM public.karixo_rls_booked_slot_availability($1,$2::date,$2::date)`,[scheduleOwnerProfile,occupiedDate]);
    assert.deepEqual(publicOccupied.rows.map(row=>({booking_date:new Date(row.booking_date).toISOString().slice(0,10),
      start_time:row.start_time,end_time:row.end_time})),[{booking_date:occupiedDate,start_time:'10:00',end_time:'11:00'}],
      'anonymous availability sees only occupied time coordinates for a public enabled specialist');
    assert.deepEqual(Object.keys(publicOccupied.rows[0]).sort(),['booking_date','end_time','start_time'],
      'availability projection contains no booking, client, or payment identifiers');
    assert.equal((await runtime.query(`SELECT * FROM public.karixo_rls_booked_slot_availability($1,$2::date,$2::date)`,
      [scheduleHiddenProfile,occupiedDate])).rowCount,0,'disabled specialist booking slots are not projected');
    const calendarAcl = (await admin.query(`SELECT
      has_table_privilege('karixo_runtime','public.booking_settings','DELETE') AS can_delete_settings,
      has_column_privilege('karixo_runtime','public.booking_settings','id','INSERT') AS can_choose_settings_id,
      has_table_privilege('karixo_runtime','public.specialist_services','DELETE') AS can_delete_claims,
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.booking_settings'::regclass) AS settings_rls,
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.specialist_services'::regclass) AS claims_rls`)).rows[0];
    assert.deepEqual(calendarAcl, { can_delete_settings:false, can_choose_settings_id:false,
      can_delete_claims:false, settings_rls:true, claims_rls:true });
    assert.deepEqual((await runtime.query(`SELECT specialist_id FROM public.booking_settings ORDER BY specialist_id`)).rows,
      [{specialist_id:scheduleOwnerProfile}], 'public runtime reads only enabled schedules for approved, available profiles');
    const calendarAsOwner = await runWithRlsUserIdentity({kind:'user',subject:scheduleOwner}, () => database.transaction(async tx => {
      const settings = await tx.execute(sql`SELECT specialist_id FROM public.booking_settings ORDER BY specialist_id`);
      const hiddenRules = await tx.execute(sql`SELECT id FROM public.availability_rules WHERE specialist_id=${scheduleHiddenProfile}`);
      const hiddenConfig = await tx.execute(sql`SELECT id FROM public.service_booking_configs WHERE specialist_id=${scheduleHiddenProfile}`);
      const hiddenClaim = await tx.execute(sql`SELECT id FROM public.specialist_services WHERE specialist_id=${scheduleHiddenProfile}`);
      const crossUpdate = await tx.execute(sql`UPDATE public.booking_settings SET daily_capacity=99 WHERE specialist_id=${scheduleHiddenProfile} RETURNING id`);
      const ownUpdate = await tx.execute(sql`UPDATE public.booking_settings SET daily_capacity=9 WHERE specialist_id=${scheduleOwnerProfile} RETURNING id`);
      const ownInsert = await tx.execute(sql`INSERT INTO public.availability_exceptions(specialist_id,exception_date,reason)
        VALUES (${scheduleOwnerProfile},'2099-01-01','owner fixture') RETURNING id`);
      // Reproduce the specialist service-save write sequence with the real
      // least-privilege runtime role and a signed owner identity. This is a
      // PostgreSQL integration check, not a mocked permission assertion.
      const ownClaimInsert = await tx.execute(sql`INSERT INTO public.specialist_services(specialist_id,service_id,is_active)
        VALUES (${scheduleOwnerProfile},${scheduleWriteService},true) RETURNING id`);
      const ownQualificationInsert = await tx.execute(sql`INSERT INTO public.specialist_service_qualifications
        (specialist_id,service_id,status,path,evidence_summary)
        VALUES (${scheduleOwnerProfile},${scheduleWriteService},'review_required','documented','{}'::jsonb) RETURNING id`);
      const ownConfigInsert = await tx.execute(sql`INSERT INTO public.service_booking_configs
        (specialist_id,service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,
         duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,
         service_area_city_ids,service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
         VALUES (${scheduleOwnerProfile},${scheduleWriteService},'direct','appointment','direct_booking',false,0,
         60,'120.00',true,'["online"]'::jsonb,false,true,false,'[]'::jsonb,NULL,false,NULL,false,statement_timestamp()) RETURNING id`);
      const ownConfigUpdate = await tx.execute(sql`UPDATE public.service_booking_configs SET
        booking_type='direct',service_category='appointment',booking_mode='direct_booking',is_deposit_required=false,
        deposit_percentage=0,duration_minutes=45,price_override='125.00',is_active=true,delivery_modes='["online"]'::jsonb,
        requires_visit=false,requires_scheduling=true,accepts_urgent=false,service_area_city_ids='[]'::jsonb,
        service_radius_km=NULL,allows_outside_area=false,customer_prerequisites=NULL,accepts_milestone_work=false,
        updated_at=statement_timestamp() WHERE specialist_id=${scheduleOwnerProfile} AND service_id=${scheduleWriteService} RETURNING id`);
      let forgedInsertRejected = false;
      try {
        await tx.transaction(savepoint => savepoint.execute(sql`INSERT INTO public.booking_settings(specialist_id)
          VALUES (${scheduleHiddenProfile})`));
      } catch { forgedInsertRejected = true; }
      return { settings:settings.rows, hiddenRules:hiddenRules.rowCount, hiddenConfig:hiddenConfig.rowCount,
        hiddenClaim:hiddenClaim.rowCount, crossUpdate:crossUpdate.rowCount, ownUpdate:ownUpdate.rowCount,
        ownInsert:ownInsert.rowCount, ownClaimInsert:ownClaimInsert.rowCount,
        ownQualificationInsert:ownQualificationInsert.rowCount, ownConfigInsert:ownConfigInsert.rowCount,
        ownConfigUpdate:ownConfigUpdate.rowCount, forgedInsertRejected };
    }));
    assert.deepEqual(calendarAsOwner.settings,[{specialist_id:scheduleOwnerProfile}]);
    assert.equal(calendarAsOwner.hiddenRules,0);
    assert.equal(calendarAsOwner.hiddenConfig,0);
    assert.equal(calendarAsOwner.hiddenClaim,0);
    assert.equal(calendarAsOwner.crossUpdate,0,'owner cannot mutate another specialist calendar');
    assert.equal(calendarAsOwner.ownUpdate,1,'signed specialist retains own calendar management');
    assert.equal(calendarAsOwner.ownInsert,1,'signed specialist retains own calendar exception creation');
    assert.equal(calendarAsOwner.ownClaimInsert,1,'real karixo_runtime may create an owned service claim');
    assert.equal(calendarAsOwner.ownQualificationInsert,1,'real karixo_runtime may create the service qualification row');
    assert.equal(calendarAsOwner.ownConfigInsert,1,'real karixo_runtime may insert the configuration columns written by the API');
    assert.equal(calendarAsOwner.ownConfigUpdate,1,'real karixo_runtime may update the configuration columns written by the API');
    assert.equal(calendarAsOwner.forgedInsertRejected,true,'signed specialist cannot create a calendar for a different specialist');

    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      UPDATE public.bookings SET status='cancelled',updated_at=clock_timestamp() WHERE id=${scheduleBooking}`)),
      error=>['42501','23514'].includes(error.cause?.code??error.code),
      'a participant cannot commit a direct status rewrite without its state-machine event and stats receipt');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      UPDATE public.bookings SET is_paid=true WHERE id=${scheduleBooking}`)),
      error=>(error.cause?.code??error.code)==='42501',
      'booking participants have no direct privilege to forge paid state');
    await assert.rejects(runWithRlsUserIdentity({kind:'user',subject:scheduleClient},()=>database.transaction(async tx=>{
      await tx.execute(sql`UPDATE public.bookings SET check_in_at=clock_timestamp(),auto_release_at=clock_timestamp()+interval '30 days',
        updated_at=clock_timestamp() WHERE id=${scheduleBooking}`);
      const [event]=(await tx.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleBooking},${scheduleClient},'client','confirmed','confirmed','check_in') RETURNING id`)).rows;
      await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid)`);
    })),error=>(error.cause?.code??error.code)==='42501',
      'a valid check-in event cannot authorize unrelated deadline changes on the same booking row');

    const createdBooking = await runWithRlsUserIdentity({kind:'user',subject:scheduleClient}, () => database.transaction(async tx => {
      const [booking] = (await tx.execute(sql`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,
        booking_date,start_time,end_time,status,booking_type,booking_mode,service_category,price,deposit_amount,
        remaining_amount,is_deposit_required,risk_level,risk_score,risk_reasons)
        VALUES (${scheduleCreatedBooking},${scheduleOwnerProfile},${scheduleClientProfile},${scheduleClient},${scheduleService},
          current_date+14,'09:00','10:00','confirmed','direct','direct_booking','appointment',100,0,100,false,'LOW',10,'[]'::jsonb)
        RETURNING id`)).rows;
      const [event] = (await tx.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleCreatedBooking},${scheduleClient},'client',NULL,'confirmed','request') RETURNING id`)).rows;
      await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid)`);
      await tx.execute(sql`INSERT INTO public.booking_risk_assessments(booking_id,specialist_id,client_id,
        customer_risk_score,specialist_risk_score,overall_risk_level,customer_reasons,specialist_reasons,action_taken)
        VALUES (${scheduleCreatedBooking},${scheduleOwnerProfile},${scheduleClientProfile},10,5,'LOW','[]'::jsonb,'[]'::jsonb,'allow')`);
      return booking.id;
    }));
    assert.equal(createdBooking,scheduleCreatedBooking,'a signed client can create a priced, risk-logged booking with its event in one transaction');
    const customerStatsAfterRequest=await withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      SELECT total_bookings,active_bookings_count,is_blocked FROM public.customer_booking_stats WHERE user_id=${scheduleClient}`));
    assert.deepEqual(customerStatsAfterRequest.rows,[{total_bookings:1,active_bookings_count:1,is_blocked:false}],
      'booking request event receipt updates customer counters exactly once and initializes server-owned trust state');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      SELECT public.karixo_rls_ensure_customer_booking_stats(${scheduleOtherClientProfile})`)),
      error=>(error.cause?.code??error.code)==='42501','stats initialization helper cannot cross-bind another users client profile');
    await admin.query(`INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,status,price,auto_release_at)
      VALUES ($1,$2,$3,$4,$5,current_date+16,'09:00','10:00','waiting_confirmation',100,clock_timestamp()-interval '1 minute')`,
      [scheduleAutoReleaseBooking,scheduleOwnerProfile,scheduleClientProfile,scheduleClient,scheduleService]);
    assert.equal((await admin.query(`UPDATE public.bookings SET status='customer_confirmed',customer_confirmed_at=clock_timestamp(),
      auto_release_at=NULL,updated_at=clock_timestamp() WHERE id=$1 AND status='waiting_confirmation'`,[scheduleAutoReleaseBooking])).rowCount,1,
      'the narrowly scoped worker transition remains valid and records its paired system event and stats receipt');
    assert.equal((await withRlsUserTransaction(database,{kind:'user',subject:scheduleOtherClient},tx=>tx.execute(sql`SELECT id FROM public.bookings WHERE id=${scheduleCreatedBooking}`))).rowCount,0,
      'a different client cannot read a newly created booking');
    await assert.rejects(withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      INSERT INTO public.bookings(id,specialist_id,client_id,user_id,service_id,booking_date,start_time,end_time,
        status,booking_type,booking_mode,service_category,price,deposit_amount,remaining_amount,is_deposit_required,
        risk_level,risk_score,risk_reasons)
      VALUES ('bk_rls_wrong_price',${scheduleOwnerProfile},${scheduleClientProfile},${scheduleClient},${scheduleService},
        current_date+15,'09:00','10:00','confirmed','direct','direct_booking','appointment',1,0,1,false,'LOW',10,'[]'::jsonb)`)),
      error=>(error.cause?.code??error.code)==='42501','a signed client cannot bypass the configured service price with direct table INSERT');

    const bookingActorResult = await runWithRlsUserIdentity({kind:'user',subject:scheduleClient}, () => database.transaction(async tx => {
      await tx.execute(sql`INSERT INTO public.booking_risk_assessments(booking_id,specialist_id,client_id,
        customer_risk_score,specialist_risk_score,overall_risk_level,customer_reasons,specialist_reasons,action_taken)
        VALUES (${scheduleBooking},${scheduleOwnerProfile},${scheduleClientProfile},10,5,'LOW','[]'::jsonb,'[]'::jsonb,'allow')`);
      const [event] = (await tx.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleBooking},${scheduleClient},'client',NULL,'confirmed','request') RETURNING id`)).rows;
      const applied = (await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid) AS applied`)).rows[0].applied;
      const replayed = (await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid) AS applied`)).rows[0].applied;
      const stats = (await tx.execute(sql`SELECT total_bookings,active_bookings_count FROM public.specialist_booking_stats
        WHERE specialist_id=${scheduleOwnerProfile}`)).rows[0];
      let forgedRiskRejected=false, forgedEventRejected=false, forgedStatsRejected=false, directStatsUpdateRejected=false, riskReadDenied=false;
      try { await tx.transaction(sp => sp.execute(sql`INSERT INTO public.booking_risk_assessments(booking_id,specialist_id,client_id,
        customer_risk_score,specialist_risk_score,overall_risk_level,customer_reasons,specialist_reasons,action_taken)
        VALUES (${scheduleOtherBooking},${scheduleHiddenProfile},${scheduleOtherClientProfile},10,5,'LOW','[]'::jsonb,'[]'::jsonb,'allow')`)); }
      catch { forgedRiskRejected=true; }
      try { await tx.transaction(sp => sp.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleBooking},${scheduleClient},'client','confirmed','no_show','mark_no_show')`)); }
      catch { forgedEventRejected=true; }
      try { await tx.transaction(sp => sp.execute(sql`INSERT INTO public.specialist_booking_stats(id,specialist_id,total_bookings)
        VALUES (${scheduleHiddenProfile},${scheduleHiddenProfile},0)`)); }
      catch { forgedStatsRejected=true; }
      try { await tx.transaction(sp => sp.execute(sql`UPDATE public.specialist_booking_stats SET total_bookings=999
        WHERE specialist_id=${scheduleOwnerProfile}`)); }
      catch { directStatsUpdateRejected=true; }
      try { await tx.transaction(sp => sp.execute(sql`SELECT * FROM public.booking_risk_assessments WHERE booking_id=${scheduleBooking}`)); }
      catch { riskReadDenied=true; }
      const hiddenStats = await tx.execute(sql`SELECT specialist_id FROM public.specialist_booking_stats WHERE specialist_id=${scheduleHiddenProfile}`);
      await tx.execute(sql`UPDATE public.bookings SET check_in_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=${scheduleBooking}`);
      const [checkInEvent] = (await tx.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleBooking},${scheduleClient},'client','confirmed','confirmed','check_in') RETURNING id`)).rows;
      const checkInApplied=(await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${checkInEvent.id}::uuid) AS applied`)).rows[0].applied;
      return {applied,replayed,stats,forgedRiskRejected,forgedEventRejected,forgedStatsRejected,directStatsUpdateRejected,riskReadDenied,
        hiddenStats:hiddenStats.rowCount,checkInApplied};
    }));
    assert.deepEqual(bookingActorResult,{applied:true,replayed:false,stats:{total_bookings:3,active_bookings_count:3},
      forgedRiskRejected:true,forgedEventRejected:true,forgedStatsRejected:true,directStatsUpdateRejected:true,riskReadDenied:true,hiddenStats:0,checkInApplied:true},
      'booking risk inserts are linked to the signed booking owner, audit events are transition-bound, and only the event consumer mutates stats');

    const noShowResult = await runWithRlsUserIdentity({kind:'user',subject:scheduleOwner}, () => database.transaction(async tx => {
      await tx.execute(sql`UPDATE public.bookings SET status='no_show',updated_at=clock_timestamp() WHERE id=${scheduleBooking}`);
      const [event] = (await tx.execute(sql`INSERT INTO public.booking_events(booking_id,actor_id,actor_role,from_status,to_status,action)
        VALUES (${scheduleBooking},${scheduleOwner},'specialist','confirmed','no_show','mark_no_show') RETURNING id`)).rows;
      await tx.execute(sql`SELECT public.karixo_rls_apply_booking_stats_event(${event.id}::uuid)`);
      return (await tx.execute(sql`SELECT total_bookings,completed_bookings,no_show_count,active_bookings_count
        FROM public.specialist_booking_stats WHERE specialist_id=${scheduleOwnerProfile}`)).rows[0];
    }));
    assert.deepEqual(noShowResult,{total_bookings:3,completed_bookings:0,no_show_count:1,active_bookings_count:2},
      'valid specialist no-show transition updates derived counters atomically');
    const customerStatsAfterNoShow=await withRlsUserTransaction(database,{kind:'user',subject:scheduleClient},tx=>tx.execute(sql`
      SELECT total_bookings,active_bookings_count,no_show_count FROM public.customer_booking_stats WHERE user_id=${scheduleClient}`));
    assert.deepEqual(customerStatsAfterNoShow.rows,[{total_bookings:2,active_bookings_count:1,no_show_count:1}],
      'validated no-show receipt decrements the customers active count and increments no-shows exactly once');

    await admin.query(`INSERT INTO public.slot_reservations(id,specialist_id,booking_date,start_time,reserved_by,expires_at)
      VALUES ($1,$2,current_date+12,'11:00',$3,clock_timestamp()+interval '5 minutes'),
        ($4,$2,current_date+13,'13:00',$5,clock_timestamp()-interval '1 second')`,
      [slotLeaseOther,scheduleOwnerProfile,scheduleOtherClient,slotLeaseExpired,scheduleClient]);
    const slotActorResult = await runWithRlsUserIdentity({kind:'user',subject:scheduleClient}, () => database.transaction(async tx => {
      const [own] = (await tx.execute(sql`INSERT INTO public.slot_reservations(specialist_id,booking_date,start_time,reserved_by,expires_at)
        VALUES (${scheduleOwnerProfile},current_date+10,'09:00',${scheduleClient},clock_timestamp()+interval '5 minutes')
        RETURNING id,reserved_by`)).rows;
      const ownRows = await tx.execute(sql`SELECT id FROM public.slot_reservations ORDER BY id`);
      const projection = await tx.execute(sql`SELECT * FROM public.karixo_rls_active_slot_reservations(${scheduleOwnerProfile},NULL::date[])`);
      let forgedLeaseRejected=false, crossLeaseUpdate=0, deleteDenied=false, purgeLimitRejected=false;
      try { await tx.transaction(sp => sp.execute(sql`INSERT INTO public.slot_reservations(specialist_id,booking_date,start_time,reserved_by,expires_at)
        VALUES (${scheduleOwnerProfile},current_date+10,'14:00',${scheduleOtherClient},clock_timestamp()+interval '5 minutes')`)); }
      catch { forgedLeaseRejected=true; }
      crossLeaseUpdate=(await tx.execute(sql`UPDATE public.slot_reservations SET status='released' WHERE id=${slotLeaseOther} RETURNING id`)).rowCount;
      try { await tx.transaction(sp => sp.execute(sql`DELETE FROM public.slot_reservations WHERE id=${own.id}`)); }
      catch { deleteDenied=true; }
      try { await tx.transaction(sp => sp.execute(sql`SELECT public.karixo_rls_purge_slot_reservations(5001)`)); }
      catch { purgeLimitRejected=true; }
      const purged = (await tx.execute(sql`SELECT public.karixo_rls_purge_slot_reservations(20) AS deleted`)).rows[0].deleted;
      return {own,ownRows:ownRows.rows,projection:projection.rows,forgedLeaseRejected,crossLeaseUpdate,deleteDenied,purgeLimitRejected,purged};
    }));
    assert.equal(slotActorResult.own.reserved_by,scheduleClient);
    assert.equal(slotActorResult.ownRows.length,2,'a holder sees only its own lease row');
    assert.deepEqual(Object.keys(slotActorResult.projection[0]).sort(),['booking_date','held_by_caller','start_time'],
      'availability projection reveals no lease id or user id');
    assert.equal(slotActorResult.projection.length,2,'active unexpired leases hide their slots');
    assert.equal(slotActorResult.projection.filter(row=>row.held_by_caller).length,1,'projection identifies only whether a lease belongs to this caller');
    assert.equal(slotActorResult.forgedLeaseRejected,true);
    assert.equal(slotActorResult.crossLeaseUpdate,0);
    assert.equal(slotActorResult.deleteDenied,true);
    assert.equal(slotActorResult.purgeLimitRejected,true);
    assert.ok(Number(slotActorResult.purged)>=1,'bounded privileged cleanup removes expired leases');
    const slotAcl=(await admin.query(`SELECT has_table_privilege('karixo_worker','public.slot_reservations','DELETE') AS worker_delete,
      has_function_privilege('karixo_worker','public.karixo_rls_purge_slot_reservations(integer)','EXECUTE') AS worker_purge,
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.slot_reservations'::regclass) AS slot_rls,
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.specialist_booking_stats'::regclass) AS stats_rls,
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.booking_risk_assessments'::regclass) AS risk_rls`)).rows[0];
    assert.deepEqual(slotAcl,{worker_delete:false,worker_purge:true,slot_rls:true,stats_rls:true,risk_rls:true});

    await admin.query('DELETE FROM public.users WHERE id=ANY($1::text[])',[[scheduleOwner,scheduleHidden,scheduleClient,scheduleOtherClient]]);
    await admin.query('DELETE FROM public.categories WHERE id=$1',[scheduleCategory]);

    // Exercise the application session manager under the actual restricted
    // runtime DSN: signed creation works pre-auth, session lookup establishes
    // identity, and logout revokes only the presented token.
    process.env.DATABASE_URL=runtimeUrl;
    process.env.DATABASE_SSL='disable';
    process.env.DATABASE_RLS_CONTEXT_ENABLED='true';
    process.env.DATABASE_RLS_CONTEXT_SECRET=secret.toString('hex');
    const sessionManager=await import('../../src/app/api/_lib/session-manager.ts');
    await admin.query("INSERT INTO public.users(id,phone,role,is_active) VALUES ('session-app-smoke','09990000998','client',true)");
    assert.equal((await admin.query("SELECT is_active,deleted_at,suspended_at FROM public.users WHERE id='session-app-smoke'")).rowCount,1,'session smoke account exists before create');
    const appSession=await sessionManager.createSession({userId:'session-app-smoke',ip:'127.0.0.1',userAgent:'rls-integration'});
    const appAccount=await sessionManager.validateSessionAccount(appSession.token);
    assert.equal(appAccount?.id,'session-app-smoke','app bootstrap resolves the newly signed session');
    await sessionManager.revokeSession(appSession.token);
    assert.equal(await sessionManager.validateSessionAccount(appSession.token),null,'app logout revokes the bearer credential');
    await admin.query("DELETE FROM public.users WHERE id='session-app-smoke'");
  } finally {
    await runtime.query('DROP TABLE IF EXISTS public.rls_identity_fixture').catch(() => {});
    await admin.query("DELETE FROM public.identity_invoices WHERE id='00000000-0000-4000-8000-000000000901'").catch(() => {});
    await admin.query("DELETE FROM public.users WHERE id='identity-lock-user'").catch(() => {});
    if (createdIdentityProfilesFixture) await admin.query('DROP TABLE IF EXISTS public.identity_profiles').catch(() => {});
    await admin.query('DELETE FROM karixo_private.rls_signing_key WHERE singleton=true').catch(() => {});
    await Promise.all([admin.end(), tableOwner.end(), runtime.end(), otherRuntime.end(), pool.end()]);
  }
});
