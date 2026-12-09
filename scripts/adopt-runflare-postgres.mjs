#!/usr/bin/env node
// Staged, resumable ownership adoption for an EXISTING Runflare PostgreSQL DB.
// No rows are updated/deleted and no relation is dropped. The current runtime
// role keeps its pre-adoption DML through explicit bridge grants while each
// ownership change commits independently. A short lock_timeout makes contention
// fail fast; re-run after traffic drains. Switch DATABASE_URL only after
// migrations and the isolated karixo_runtime smoke test both pass.
//
// Required env: KARIXO_ADOPTION_DBA_DATABASE_URL, KARIXO_ADOPTION_LEGACY_ROLE,
// KARIXO_ADOPTION_CONFIRM_DATABASE. This one-time job requires a DBA superuser.
// Newly-created roles start NOLOGIN. An existing least-privilege runtime
// LOGIN is preserved so it can continue serving traffic during adoption; the
// legacy app LOGIN remains enabled until after the verified cutover.

import pg from "pg";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { managedPgConfig, localPgConfig } from "./managed-postgres.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const databaseUrl = process.env.KARIXO_ADOPTION_DBA_DATABASE_URL?.trim();
const legacyRole = process.env.KARIXO_ADOPTION_LEGACY_ROLE?.trim();
const confirmedDatabase = process.env.KARIXO_ADOPTION_CONFIRM_DATABASE?.trim();
const quoteIdent = (value) => `"${String(value).replaceAll('"', '""')}"`;
const safeName = /^[a-zA-Z_][a-zA-Z0-9_$]{0,62}$/;

if (!databaseUrl || !legacyRole || !confirmedDatabase || !safeName.test(legacyRole)) {
  console.error("[adopt] require DBA_DATABASE_URL, LEGACY_ROLE and exact CONFIRM_DATABASE (role must be a simple PostgreSQL identifier)");
  process.exit(2);
}

let url;
try { url = new URL(databaseUrl); }
catch { console.error("[adopt] invalid DBA database URL"); process.exit(2); }
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
let connection;
try {
  if (loopback && process.env.NODE_ENV !== "production") connection = localPgConfig(databaseUrl);
  else {
    if ((process.env.DATABASE_SSL ?? "").trim().toLowerCase() !== "verify-full" || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
      throw new Error("VERIFIED_TLS_REQUIRED");
    }
    connection = managedPgConfig(databaseUrl);
  }
} catch {
  console.error("[adopt] DBA connection must use loopback fixture mode or verified TLS");
  process.exit(2);
}

const client = new pg.Client(connection);
const appTablesSql = readFileSync(join(root, "..", "drizzle", "0062_realtime_runtime_roles.sql"), "utf8");
const grantSection = appTablesSql.match(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE([\s\S]*?) TO karixo_runtime;/)?.[1];
const appTables = [...new Set(grantSection?.matchAll(/public\.([a-zA-Z_][a-zA-Z0-9_]*)/g) ?? [])].map((match) => match[1]);
if (appTables.length !== 89) {
  console.error("[adopt] reviewed application-table allowlist mismatch; refusing adoption");
  process.exit(2);
}

// Reviewed tables created AFTER the frozen 0062 baseline whose own migrations
// grant runtime DML directly (0098). Unlike the function/RLS-only protected
// stores below, these belong in the runtime allowlist: the adoption re-grant
// must re-apply their privileges or every request touching them fails closed
// after cutover. Privilege sets mirror exactly what those migrations grant.
const postBaselineAppTables = [
  { name: "service_risk_overrides", privileges: "SELECT, INSERT, UPDATE, DELETE" },
  { name: "specialist_skills_unmapped", privileges: "SELECT, INSERT, UPDATE" },
];
const postBaselineNames = new Set(postBaselineAppTables.map((t) => t.name));

async function oneObject(statement) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '250ms'");
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function ensureRole(name, options, allowLogin = false) {
  const { rows } = await client.query("SELECT * FROM pg_catalog.pg_roles WHERE rolname=$1", [name]);
  if (rows.length === 0) {
    await client.query(`CREATE ROLE ${quoteIdent(name)} ${options}`);
    return;
  }
  const role = rows[0];
  if (role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolbypassrls || role.rolinherit || (role.rolcanlogin && !allowLogin)) {
    throw new Error(`ROLE_ATTRIBUTES_UNSAFE_OR_LOGIN_ENABLED:${name}`);
  }
  const memberships = await client.query(
    "SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=$1 LIMIT 1", [role.oid],
  );
  if (memberships.rowCount) throw new Error(`ROLE_MEMBERSHIP_UNSAFE:${name}`);
}

async function main() {
  await client.connect();
  // Bound every catalog, GRANT, policy, and ownership statement—not only the
  // per-object ALTER transactions—so an existing lock cannot stall the job.
  await client.query("SET lock_timeout = '250ms'");
  await client.query("SET statement_timeout = '10s'");
  const { rows: [db] } = await client.query(`
    SELECT current_database() AS name, current_user AS actor,
      r.rolsuper AS actor_superuser, d.datdba AS database_owner,
      n.nspowner AS public_owner
    FROM pg_catalog.pg_roles r
    JOIN pg_catalog.pg_database d ON d.datname=current_database()
    JOIN pg_catalog.pg_namespace n ON n.nspname='public'
    WHERE r.rolname=current_user
  `);
  if (!db || db.name !== confirmedDatabase || !db.actor_superuser) {
    throw new Error("DBA_SUPERUSER_AND_EXACT_DATABASE_CONFIRMATION_REQUIRED");
  }
  if (["karixo_migrator", "karixo_runtime", "authenticated"].includes(legacyRole)) {
    throw new Error("LEGACY_ROLE_MUST_BE_A_DISTINCT_EXISTING_APPLICATION_LOGIN");
  }
  const { rows: [legacy] } = await client.query(
    "SELECT * FROM pg_catalog.pg_roles WHERE rolname=$1", [legacyRole],
  );
  if (!legacy || !legacy.rolcanlogin || legacy.rolsuper || legacy.rolcreatedb || legacy.rolcreaterole || legacy.rolbypassrls) {
    throw new Error("LEGACY_ROLE_MUST_BE_LOGIN_WITHOUT_ADMIN_OR_BYPASS_ATTRIBUTES");
  }
  const membership = await client.query(
    "SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=$1 LIMIT 1", [legacy.oid],
  );
  if (membership.rowCount) throw new Error("LEGACY_ROLE_MUST_HAVE_NO_ROLE_MEMBERSHIPS");
  // Reviewed objects created after the original 0062 allowlist. These are
  // function/RLS-only data stores and must not inherit the runtime table ACL.
  const protectedTables = new Set([
    "booking_stats_event_receipts",
    "specialist_private_profiles",
    "user_auth_credentials",
  ]);
  // 0107 added the public marketplace listing view: the only user-facing route
  // to a specialist's name once `users` is RLS-protected. Its ACL is set by the
  // migration (SELECT to karixo_runtime + guarded karixo_backend_api), so it is
  // approved here purely so the inventory guard recognises it.
  const approvedViews = new Set(["karixo_marketplace_requests", "karixo_marketplace_specialist_accounts"]);
  const expected = new Set([...appTables, ...postBaselineNames, ...protectedTables, ...approvedViews,
    "_karixo_migrations", "_karixo_managed_migration_state"]);
  const { rows: relations } = await client.query(`
    SELECT c.relname, c.relkind, c.relowner, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S')
    ORDER BY c.relname
  `);
  const actualTables = new Set(relations.filter(r => ["r", "p"].includes(r.relkind)).map(r => r.relname));
  const missing = [...appTables].filter(name => !actualTables.has(name));
  const unexpectedTables = [...actualTables].filter(name => !expected.has(name));
  const unsupportedRelations = relations.filter(r =>
    !["r", "p", "S"].includes(r.relkind) && !(r.relkind === "v" && approvedViews.has(r.relname)));
  if (missing.length || unexpectedTables.length || unsupportedRelations.length) {
    throw new Error(`SCHEMA_INVENTORY_DRIFT:missing=${missing.length}:unexpected=${unexpectedTables.length}:unsupported=${unsupportedRelations.length}`);
  }
  if (relations.some(r => r.relkind === "S")) {
    throw new Error("APPLICATION_SEQUENCES_REQUIRE_REVIEWED_RUNTIME_SEQUENCE_GRANTS");
  }

  // Refuse a forced-RLS table owned by the legacy app role: the bridge policy
  // cannot safely emulate the old owner's forced-policy behavior without a
  // per-table review. Normal RLS owner-bypass is preserved by a transition
  // policy scoped only to the old login.
  const forcedOwned = relations.filter(r => r.relowner === legacy.oid && r.relforcerowsecurity);
  if (forcedOwned.length) throw new Error(`FORCED_RLS_OWNERSHIP_REQUIRES_MANUAL_REVIEW:${forcedOwned.length}`);
  const restrictiveLegacyPolicies = await client.query(`
    SELECT count(*)::int AS count FROM pg_catalog.pg_policies p
    JOIN pg_catalog.pg_class c ON c.relname=p.tablename
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace AND n.nspname=p.schemaname
    WHERE n.nspname='public' AND c.relowner=$1 AND c.relrowsecurity AND p.permissive='RESTRICTIVE'
  `, [legacy.oid]);
  if (restrictiveLegacyPolicies.rows[0].count) {
    throw new Error(`RESTRICTIVE_RLS_OWNER_BRIDGE_REQUIRES_MANUAL_REVIEW:${restrictiveLegacyPolicies.rows[0].count}`);
  }

  const { rows: [auth] } = await client.query("SELECT * FROM pg_catalog.pg_roles WHERE rolname='authenticated'");
  if (auth && (auth.rolcanlogin || auth.rolsuper || auth.rolcreatedb || auth.rolcreaterole || auth.rolbypassrls)) {
    throw new Error("AUTHENTICATED_ROLE_ATTRIBUTES_UNSAFE");
  }
  if (auth) {
    const authMembership = await client.query("SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=$1 LIMIT 1", [auth.oid]);
    if (authMembership.rowCount) throw new Error("AUTHENTICATED_ROLE_MEMBERSHIP_UNSAFE");
  }

  // New roles start NOLOGIN: an unset password must never create a usable
  // network principal. Set a secret and enable LOGIN in the provider console
  // only after the owner/permission verification and before credential cutover.
  await ensureRole("karixo_migrator", "NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT");
  // An existing LOGIN runtime may still be serving traffic. Preserve its
  // login state; ACL replacement below is atomic and keeps service DML alive.
  await ensureRole("karixo_runtime", "NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT", true);
  if (!auth) await client.query("CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT");
  const { rows: [migrator] } = await client.query("SELECT oid FROM pg_catalog.pg_roles WHERE rolname='karixo_migrator'");
  const { rows: [runtime] } = await client.query("SELECT oid FROM pg_catalog.pg_roles WHERE rolname='karixo_runtime'");
  if (migrator.oid === legacy.oid || runtime.oid === legacy.oid || migrator.oid === runtime.oid) throw new Error("ROLE_IDENTITY_COLLISION");

  // Create a narrow compatibility bridge before transferring ownership. These
  // grants preserve only rights the old role had implicitly as owner; existing
  // explicit ACLs on other relations are left untouched by ALTER OWNER.
  for (const relation of relations.filter(r => r.relowner === legacy.oid)) {
    const kind = relation.relkind === "S" ? "SEQUENCE" : "TABLE";
    await client.query(`GRANT ALL PRIVILEGES ON ${kind} public.${quoteIdent(relation.relname)} TO ${quoteIdent(legacyRole)}`);
  }
  if (db.public_owner === legacy.oid) {
    await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${quoteIdent(legacyRole)}`);
  }
  if (db.database_owner === legacy.oid) {
    await client.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${quoteIdent(db.name)} TO ${quoteIdent(legacyRole)}`);
  }
  const { rows: legacyRls } = await client.query(`
    SELECT c.relname FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relowner=$1 AND c.relrowsecurity AND NOT c.relforcerowsecurity
  `, [legacy.oid]);
  for (const { relname } of legacyRls) {
    const policy = `karixo_adopt_${relname}`.slice(0, 63);
    const existingPolicy = await client.query(
      `SELECT permissive, roles, cmd, qual, with_check FROM pg_catalog.pg_policies
       WHERE schemaname='public' AND tablename=$1 AND policyname=$2`,
      [relname, policy],
    );
    if (!existingPolicy.rowCount) {
      await client.query(`CREATE POLICY ${quoteIdent(policy)} ON public.${quoteIdent(relname)} FOR ALL TO ${quoteIdent(legacyRole)} USING (true) WITH CHECK (true)`);
    } else {
      const p = existingPolicy.rows[0];
      if (p.permissive !== "PERMISSIVE" || p.cmd !== "ALL" || !p.roles.includes(legacyRole) ||
          p.qual?.replace(/[()\s]/g, "") !== "true" || p.with_check?.replace(/[()\s]/g, "") !== "true") {
        throw new Error(`ADOPTION_POLICY_NAME_COLLISION:${relname}`);
      }
    }
  }
  const { rows: legacyTypes } = await client.query(`
    SELECT t.typname FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname='public' AND t.typtype IN ('e','d','r') AND t.typowner=$1
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend x
        WHERE x.classid='pg_catalog.pg_type'::pg_catalog.regclass AND x.objid=t.oid AND x.deptype='e')
  `, [legacy.oid]);
  for (const { typname } of legacyTypes) {
    await client.query(`GRANT USAGE ON TYPE public.${quoteIdent(typname)} TO ${quoteIdent(legacyRole)}`);
  }
  const { rows: legacyRoutines } = await client.query(`
    SELECT p.oid::pg_catalog.regprocedure::text AS signature FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proowner=$1 AND p.prokind IN ('f','p','a')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend x
        WHERE x.classid='pg_catalog.pg_proc'::pg_catalog.regclass AND x.objid=p.oid AND x.deptype='e')
  `, [legacy.oid]);
  for (const { signature } of legacyRoutines) {
    await client.query(`GRANT EXECUTE ON ROUTINE ${signature} TO ${quoteIdent(legacyRole)}`);
  }

  await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO karixo_migrator`);
  await client.query(`GRANT CONNECT ON DATABASE ${quoteIdent(db.name)} TO karixo_runtime`);
  await client.query(`REVOKE CREATE ON SCHEMA public FROM karixo_runtime`);
  await client.query(`GRANT USAGE ON SCHEMA public TO karixo_runtime`);

  let changed = 0;
  for (const relation of relations.filter(r => r.relkind !== "S" && r.relowner !== migrator.oid)) {
    const kind = relation.relkind === "r" || relation.relkind === "p" ? "TABLE"
      : relation.relkind === "v" && approvedViews.has(relation.relname) ? "VIEW" : "";
    if (!kind) throw new Error(`UNSUPPORTED_RELATION_KIND:${relation.relkind}`);
    await oneObject(`ALTER ${kind} public.${quoteIdent(relation.relname)} OWNER TO karixo_migrator`);
    changed++;
  }

  // The active migrations define enums/domains/ranges and trigger routines in
  // public. Transfer application-owned ones, never extension members.
  const { rows: types } = await client.query(`
    SELECT t.typname, t.typtype, t.oid
    FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname='public' AND t.typtype IN ('e','d','r')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend x
        WHERE x.classid='pg_catalog.pg_type'::pg_catalog.regclass AND x.objid=t.oid AND x.deptype='e')
    ORDER BY t.typname
  `);
  for (const type of types) {
    const { rows: [owner] } = await client.query("SELECT typowner FROM pg_catalog.pg_type WHERE oid=$1", [type.oid]);
    if (owner.typowner !== migrator.oid) {
      await oneObject(`ALTER TYPE public.${quoteIdent(type.typname)} OWNER TO karixo_migrator`);
      changed++;
    }
  }

  const { rows: routines } = await client.query(`
    SELECT p.oid, p.prokind, p.proowner, p.oid::pg_catalog.regprocedure::text AS signature
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind IN ('f','p','a')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend x
        WHERE x.classid='pg_catalog.pg_proc'::pg_catalog.regclass AND x.objid=p.oid AND x.deptype='e')
    ORDER BY p.proname, p.oid
  `);
  for (const routine of routines) {
    if (routine.proowner === migrator.oid) continue;
    const verb = routine.prokind === "p" ? "PROCEDURE" : routine.prokind === "a" ? "AGGREGATE" : "FUNCTION";
    await oneObject(`ALTER ${verb} ${routine.signature} OWNER TO karixo_migrator`);
    changed++;
  }

  // Transfer public schema only after its objects. Keep each operation
  // separately committed and re-runnable; data and old DML ACLs are untouched.
  const { rows: [schema] } = await client.query("SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='public'");
  if (schema.nspowner !== migrator.oid) {
    await oneObject("ALTER SCHEMA public OWNER TO karixo_migrator");
    changed++;
  }
  if (db.database_owner !== migrator.oid) {
    await client.query(`ALTER DATABASE ${quoteIdent(db.name)} OWNER TO karixo_migrator`);
    changed++;
  }

  // PostgreSQL ownership transfer can remove grants whose grantor was the old
  // owner. Re-apply the temporary bridge *after* ownership changes; before
  // transfer, GRANT to the owner itself can be optimized to an implicit right.
  for (const relation of relations.filter(r => r.relowner === legacy.oid)) {
    await client.query(`GRANT ALL PRIVILEGES ON TABLE public.${quoteIdent(relation.relname)} TO ${quoteIdent(legacyRole)}`);
  }
  if (db.public_owner === legacy.oid) {
    await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${quoteIdent(legacyRole)}`);
  }
  if (db.database_owner === legacy.oid) {
    await client.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${quoteIdent(db.name)} TO ${quoteIdent(legacyRole)}`);
  }
  for (const { typname } of legacyTypes) {
    await client.query(`GRANT USAGE ON TYPE public.${quoteIdent(typname)} TO ${quoteIdent(legacyRole)}`);
  }
  for (const { signature } of legacyRoutines) {
    await client.query(`GRANT EXECUTE ON ROUTINE ${signature} TO ${quoteIdent(legacyRole)}`);
  }

  // Replace runtime ACLs in one transaction. A live karixo_runtime keeps its
  // previous grants until this transaction commits the exact allowlist, so no
  // half-granted window is exposed to concurrent application queries.
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '250ms'");
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM karixo_runtime");
    await client.query("REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM karixo_runtime");
    // Functions are part of the runtime contract, not just tables. Every RLS
    // policy that scopes rows calls a helper (karixo_rls_user_id,
    // karixo_rls_active_staff, the chat/marketplace counterpart predicates) and
    // the pre-auth, revoke-all and activity lanes call signature-bound definer
    // RPCs. Revoking EXECUTE wholesale and restoring only table privileges would
    // leave each of those policies raising 42501 the first time the application
    // queries the table. Snapshot exactly what the role could already execute,
    // then re-apply that same set after the revoke — no widening beyond the
    // state the reviewed migrations granted.
    const { rows: runtimeFunctionGrants } = await client.query(`
      SELECT format('public.%I(%s)', p.proname,
                    pg_catalog.pg_get_function_identity_arguments(p.oid)) AS signature
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proacl IS NOT NULL
        AND pg_catalog.pg_function_is_visible(p.oid)
        AND EXISTS (
          SELECT 1 FROM pg_catalog.aclexplode(p.proacl) x
          WHERE x.grantee = 'karixo_runtime'::regrole AND x.privilege_type = 'EXECUTE'
        )
      ORDER BY p.proname
    `);
    await client.query("REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM karixo_runtime");
    for (const { signature } of runtimeFunctionGrants) {
      await client.query(`GRANT EXECUTE ON FUNCTION ${signature} TO karixo_runtime`);
    }
    const grantList = appTables.map(name => `public.${quoteIdent(name)}`).join(", ");
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${grantList} TO karixo_runtime`);
    for (const table of postBaselineAppTables) {
      await client.query(`GRANT ${table.privileges} ON TABLE public.${quoteIdent(table.name)} TO karixo_runtime`);
    }
    // Public account hard-delete is not used by product flows (account closure
    // is an explicit anonymizing update). Keep it out of the runtime allowlist.
    await client.query("REVOKE DELETE ON TABLE public.users FROM karixo_runtime");
    await client.query("REVOKE UPDATE, DELETE ON TABLE public.ledger_entries, public.financial_audit_logs FROM karixo_runtime");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }

  const { rows: [proof] } = await client.query(`
    SELECT d.datdba=$1 AND n.nspowner=$1 AS owners_ready
    FROM pg_catalog.pg_database d CROSS JOIN pg_catalog.pg_namespace n
    WHERE d.datname=current_database() AND n.nspname='public'
  `, [migrator.oid]);
  if (proof?.owners_ready !== true) throw new Error("OWNERSHIP_PROOF_FAILED");
  const { rows: [runtimeOwnership] } = await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relowner IN (
        SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('karixo_runtime','authenticated')
      )
    ) AS runtime_still_owns_relation
  `);
  if (runtimeOwnership.runtime_still_owns_relation) throw new Error("RUNTIME_ROLE_OWNS_RELATION");
  const { rows: effectiveAcl } = await client.query(`
    SELECT c.relname,
      has_table_privilege('karixo_runtime', c.oid, 'SELECT') AS can_select,
      has_table_privilege('karixo_runtime', c.oid, 'INSERT') AS can_insert,
      has_table_privilege('karixo_runtime', c.oid, 'UPDATE') AS can_update,
      has_table_privilege('karixo_runtime', c.oid, 'DELETE') AS can_delete
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
  `);
  const postBaselinePrivileges = new Map(postBaselineAppTables.map((t) => [t.name, t.privileges]));
  for (const acl of effectiveAcl) {
    const allowlisted = appTables.includes(acl.relname);
    const postBaseline = postBaselinePrivileges.get(acl.relname);
    const appendOnly = ["ledger_entries", "financial_audit_logs"].includes(acl.relname);
    const expected = postBaseline
      ? {
          can_select: /SELECT/.test(postBaseline),
          can_insert: /INSERT/.test(postBaseline),
          can_update: /UPDATE/.test(postBaseline),
          can_delete: /DELETE/.test(postBaseline),
        }
      : {
          can_select: allowlisted,
          can_insert: allowlisted,
          can_update: allowlisted && !appendOnly,
          can_delete: allowlisted && !appendOnly && acl.relname !== "users",
        };
    if (Object.keys(expected).some(key => acl[key] !== expected[key])) {
      throw new Error(`RUNTIME_ACL_OUTSIDE_ALLOWLIST:${acl.relname}`);
    }
  }
  const { rows: publicDefiners } = await client.query(`
    SELECT p.proname FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a ON true
    WHERE n.nspname='public' AND p.prosecdef AND a.grantee=0 AND a.privilege_type='EXECUTE'
  `);
  if (publicDefiners.length) throw new Error(`PUBLIC_SECURITY_DEFINER_EXECUTE:${publicDefiners.length}`);

  console.log(JSON.stringify({
    component: "adopt-runflare-postgres",
    event: "ownership_ready",
    database: db.name,
    legacyRole,
    migratorRole: "karixo_migrator",
    runtimeRole: "karixo_runtime",
    changedObjects: changed,
    applicationRelations: appTables.length + postBaselineAppTables.length,
    legacyDmlBridgeRetained: true,
    credentials: "set externally before release/cutover",
    next: "set role passwords; run release with MIGRATION_DATABASE_URL; verify karixo_runtime; then switch DATABASE_URL",
  }));
}

main().catch(error => {
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,24}$/.test(error.code) ? error.code : error.message;
  console.error("[adopt] stopped safely (no row data changed)", code);
  process.exitCode = 1;
}).finally(() => client.end().catch(() => {}));
