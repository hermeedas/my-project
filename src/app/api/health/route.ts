import { db, pool } from "@/db";
import { sql } from "drizzle-orm";
import { withRlsUserTransaction } from "@/db/rls-identity";

import { runtimePgConfig } from "../../../../scripts/managed-postgres.mjs";
import { managedTargetProof } from "../../../../scripts/managed-target.mjs";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/** Readiness smoke check: connectivity and key schema/SELECT permissions. */
export async function GET() {
  try {
    await db.execute(sql`
      SELECT u.username, u.must_change_password, s.id,
             r.bucket_key, p.id, m.id
      FROM public.users u
      CROSS JOIN public.sessions s
      CROSS JOIN public.rate_limit_buckets r
      CROSS JOIN public.payments p
      CROSS JOIN public.scheduled_runs m
      LIMIT 0
    `);
    const env = process.env;
    const managedRuntime = env.KARIXO_MANAGED_RUNTIME === "true";
    const production = env.NODE_ENV === "production";
    const sha = env.KARIXO_RELEASE_SHA;
    if (managedRuntime && (!sha || !/^[a-f0-9]{40}$/.test(sha))) throw new Error("invalid_release_version");

    if (production || managedRuntime) {
      if (env.DATABASE_RLS_CONTEXT_ENABLED !== "true" || !/^[a-fA-F0-9]{64}$/.test(env.DATABASE_RLS_CONTEXT_SECRET ?? "")) {
        throw new Error("rls_context_not_ready");
      }
      const config = runtimePgConfig(env.DATABASE_URL ?? "", env);
      if (config.user !== "karixo_runtime") throw new Error("runtime_role_not_approved");
      const { rows: [role] } = await pool.query(`SELECT current_user AS name,
        NOT (r.rolsuper OR r.rolbypassrls OR r.rolreplication OR r.rolcreaterole OR r.rolcreatedb)
        AND current_user='karixo_runtime' AND r.rolcanlogin AND NOT r.rolinherit
        AND d.datdba<>r.oid
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','karixo_ops') AND n.nspowner=r.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname IN ('public','karixo_ops') AND c.relowner=r.oid)
        AND NOT has_database_privilege(current_user,current_database(),'CREATE')
        AND NOT has_schema_privilege(current_user,'public','CREATE')
        AND CASE WHEN to_regnamespace('karixo_ops') IS NULL THEN true
          ELSE NOT has_schema_privilege(current_user,'karixo_ops','CREATE') END
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS safe
        FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=current_database()
        WHERE r.rolname=current_user`);
      if (role?.safe !== true) throw new Error("runtime_role_not_approved");
      const { rows: [rls] } = await pool.query(`SELECT
        public.karixo_rls_context_ready() AS key_ready,
        EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.users'::regclass AND relrowsecurity) AS users_rls,
        EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.users'::regclass
          AND polname='karixo_users_self_or_staff_select') AS users_policy`);
      if (rls?.key_ready !== true || rls.users_rls !== true || rls.users_policy !== true) throw new Error("rls_schema_not_ready");
      const identity = await withRlsUserTransaction(db, { kind: "user", subject: "karixo_health_probe" }, async tx => {
        const result = await tx.execute(sql`SELECT public.karixo_rls_user_id() AS subject`);
        return (result as unknown as { rows: Array<{ subject: string | null }> }).rows[0]?.subject;
      });
      if (identity !== "karixo_health_probe") throw new Error("rls_identity_not_ready");
    }

    if (managedRuntime) {
      const config = runtimePgConfig(env.DATABASE_URL ?? "", env);
      const proof = managedTargetProof(env, config);
      if ((await pool.query(proof.text, proof.values)).rows[0]?.matched !== true) {
        throw new Error("managed_target_unverified");
      }
    }
    return Response.json(managedRuntime ? { ok: true, release: sha } : { ok: true }, { headers });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
