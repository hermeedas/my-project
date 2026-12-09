#!/usr/bin/env node
// Explicit P9 reconciliation. No implicit deploy-time writes; managed targets
// use the same independent endpoint and database proof as the migration tools.
import { statSync, realpathSync } from "node:fs";
import pg from "pg";
import { countRbacChanges as changes, hasRbacConflicts as blocked, inspectRbac as inspect } from "./rbac-state.mjs";
import { managedPgConfig, safePgCode } from "./managed-postgres.mjs";
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from "./managed-target.mjs";

const roleLabels = {
  guest: "مهمان", client: "مشتری", specialist: "متخصص", moderator: "ناظر",
  support_agent: "پشتیبان", financial_manager: "مدیر مالی", admin: "مدیر", super_admin: "مدیر ارشد",
};

function disposableConfig() {
  // Never parse a DSN for a local write. Only the private runner's socket,
  // database and role are allowed on this path.
  const host = process.env.KARIXO_RBAC_TEST_SOCKET;
  if (!host || !/^\/tmp\/karixo-qa\.[A-Za-z0-9]+\/sock$/.test(host) || realpathSync(host) !== host) throw new Error("INVALID_FIXTURE");
  const stat = statSync(host);
  if (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || !statSync(`${host}/.s.PGSQL.5432`).isSocket()) throw new Error("INVALID_FIXTURE");
  return { host, port: 5432, user: "karixo_qa", database: "postgres", ssl: false, connectionTimeoutMillis: 5000 };
}

function managedConfig() {
  const config = managedPgConfig(process.env.DATABASE_URL ?? "");
  const id = parseManagedTargetId(process.env.KARIXO_MANAGED_TARGET_ID);
  if (!id || !matchesManagedEndpoint(config, process.env.KARIXO_MANAGED_TARGET_ENDPOINT)) throw new Error("INVALID_TARGET");
  return { config, proof: managedTargetQuery(id, config.database, config.user) };
}

async function main() {
  const [mode, target, ...extra] = process.argv.slice(2);
  if (extra.length || !["--check", "--apply"].includes(mode) || !["--managed", "--local-test"].includes(target)) {
    console.error("Usage: node --import tsx scripts/sync-rbac.mjs --check|--apply --managed|--local-test");
    process.exitCode = 2;
    return;
  }
  let config, proof;
  try {
    if (target === "--managed") ({ config, proof } = managedConfig());
    else config = disposableConfig();
  } catch {
    console.error("[sync-rbac] target configuration refused");
    process.exitCode = 2;
    return;
  }
  const { rolePermissions: matrix } = await import("../src/core/auth/rbac.ts");
  if (Object.keys(matrix).length !== Object.keys(roleLabels).length || Object.keys(matrix).some((k) => !Object.hasOwn(roleLabels, k))) throw new Error("INVALID_MATRIX");
  const apply = mode === "--apply";
  const client = new pg.Client(config);
  try {
    await client.connect();
    await client.query(apply ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '20s'; SET LOCAL lock_timeout = '5s'; SET LOCAL search_path = pg_catalog, public");
    const { rows: [identity] } = proof ? await client.query(proof) : await client.query(`SELECT
      inet_server_addr() IS NULL AND current_database() = 'postgres' AND current_user = 'karixo_qa'
      AND current_setting('listen_addresses') = '' AND NOT pg_is_in_recovery() AS matched`);
    if (identity?.matched !== true) throw new Error("TARGET_REFUSED");
    if (apply) await client.query("LOCK TABLE public.roles, public.permissions, public.role_permissions IN SHARE ROW EXCLUSIVE MODE");
    const plan = await inspect(client, matrix);
    if (!apply || blocked(plan)) {
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ status: blocked(plan) ? "review_required" : changes(plan) ? "drift" : "current", ...plan }));
      if (blocked(plan) || changes(plan)) process.exitCode = 3;
      return;
    }
    for (const key of plan.missingRoles) await client.query(
      "INSERT INTO public.roles(key,name,is_system) VALUES($1,$2,true)", [key, roleLabels[key]]);
    for (const key of plan.missingPermissions) await client.query(
      "INSERT INTO public.permissions(key,name,module) VALUES($1,$1,$2)", [key, key.split('.')[0]]);
    const inserted = await client.query(`INSERT INTO public.role_permissions(role_id,permission_id)
      SELECT r.id,p.id FROM jsonb_to_recordset($1::jsonb) AS link(role text,permission text)
      JOIN public.roles r ON r.key=link.role JOIN public.permissions p ON p.key=link.permission`, [JSON.stringify(plan.missingLinks)]);
    const after = await inspect(client, matrix);
    if (inserted.rowCount !== plan.missingLinks.length || changes(after) || blocked(after) || after.preservedOtherLinks !== plan.preservedOtherLinks) throw new Error("POSTCHECK_FAILED");
    await client.query("COMMIT");
    console.log(JSON.stringify({ status: "applied", rolesAdded: plan.missingRoles.length, permissionsAdded: plan.missingPermissions.length,
      linksAdded: inserted.rowCount, preservedOtherLinks: after.preservedOtherLinks }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[sync-rbac] reconciliation failed", safePgCode(error));
    process.exitCode = 1;
  } finally { await client.end(); }
}

main().catch((error) => {
  console.error("[sync-rbac] unable to reconcile", safePgCode(error));
  process.exitCode = 1;
});
