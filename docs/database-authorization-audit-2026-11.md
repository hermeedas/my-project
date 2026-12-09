# Database authorization audit — 2026-11

## Scope and evidence

This is a source-and-isolated-database audit of the current application branch, not a claim that a live deployment was inspected. No Production, Runflare, or other operator DSN was used.

Reviewed:

- The schema declarations in `src/db/schema.ts` and the migration chain through `0095_user_appeals_rls_boundary.sql`, plus the Runflare role bootstrap and Runflare worker/service grant files.
- The runtime relation allowlist and table-level grants in `drizzle/0062_realtime_runtime_roles.sql`; the current access map contains 89 relations from that baseline. Forty-eight of those 89 map rows still say `NO RLS marker`; each needs a relation-specific review because a separately audited function, view, or column grant can change the effective boundary.
- Server API and service callsites, including the current 165-route / 215-handler inventory exercised by the disposable API authorization suite. Source-reference counts are discovery evidence only; they do not prove a call path is safe.
- The application pool and transaction-bound identity adapter, as well as separately instantiated worker, maintenance, identity-worker, migration/release, and KIV database pools.
- PostgreSQL RLS acceptance against a fresh socket-only disposable cluster, which applies the actual migration chain and runs with distinct migrator, runtime, authenticated, backend, worker, and identity-job fixture roles. The runtime catalog assertions added in the RLS suite verify selected effective grants; they are not an exhaustive dump of every relation/function ACL.

Migrations contain historical replacements and drops; raw counts of `CREATE POLICY`, functions, triggers, or `SECURITY DEFINER` statements across migration files are not current-catalog counts. `karixo_marketplace_requests` is the application view found in the Drizzle schema: it is a `security_barrier` projection with an explicit marketplace-status filter. It is not equivalent to `security_invoker`; its safety continues to depend on the hand-curated projection and predicates in migration 0088.

## Effective architecture established from source and disposable PostgreSQL

- The web pool in `src/db/index.ts` uses `runtimePgConfig`, bounded timeouts, and `installRlsPoolHooks`. Identity binding is opt-in via `DATABASE_RLS_CONTEXT_ENABLED=true`; route code must run work inside `withCallerUser`/`withRlsUserTransaction` (or the corresponding signed wrapper) for that adapter to bind an identity.
- The principal bootstrap in `deploy/runflare/postgres-roles.sql` separates `karixo_runtime` from `karixo_migrator`; migration 0062 requires the runtime principal to be non-superuser, non-owner, non-`BYPASSRLS`, without create privileges or role memberships. The isolated RLS test verifies the runtime role's non-inheritance/no-membership contract.
- The runtime receives a finite table allowlist, but that baseline grants table-wide DML. Later migrations must explicitly revoke or narrow privileges relation by relation; enabling RLS alone does not remove column privileges or protect against an unscoped application query when no policy matches.
- Worker and maintenance programs create their own pools and are not instrumented by the web pool hook. `karixo_worker` is guarded by a separate deployment grant file and a runtime role check. The identity worker also constructs a separate pool and requires a restricted identity-job membership for billing mode. KIV uses a separately validated private database and a separate pool. These role and endpoint contracts are source-verified here; no deployed environment was inspected.
- Security-definer functions and owner-executed views are alternate access paths, not automatic proof of safety. Each requires review of owner, fixed `search_path`, execute grants, actor binding, output shape, and its internal predicates. The support-ticket migration’s workload selector is deliberately reduced to a single eligible agent ID; the appeals target resolver is bound to the transaction identity.

## Highest completed remediation: private Trust Appeals

Before this turn, `appeals` had no RLS marker while the runtime inherited the baseline DML grant. The only application route checked the owner in application code, relied on a global related-ID duplicate query, and did not establish an explicit RLS identity scope for its operations. The row contains private reasons/evidence and review data.

Migration `0095_user_appeals_rls_boundary.sql` now:

- Enables RLS; permits row reads only to the appeal owner or an active administrator/super-administrator.
- Restricts insert ownership to the signed caller, active client/specialist role, initial `PENDING` state, bounded reason/evidence, and a target that is actually owned/participated in: own booking, own verification document, or the caller’s own account restriction.
- Uses an advisory transaction lock and a database-side duplicate-pending check scoped to `(owner, related type, related ID)`, so a second user cannot block another user’s appeal and concurrent requests cannot race around the check.
- Revokes runtime UPDATE/DELETE and grants column-scoped INSERT privileges only (including nullable columns that Drizzle emits as `DEFAULT`); the database trigger enforces that review columns remain null and state remains initial. The trigger is append-only for application roles.
- Updates `/api/appeals` to use `withCallerUser`, bounded JSON parsing, target validation, owner-scoped duplicate detection, private/no-store responses, and a per-user creation rate limit.

Disposable PostgreSQL coverage verifies actual catalog grants/RLS, owner/admin positive reads, cross-user and unauthorized-staff negative reads, owner-bound/target-bound submissions, database-enforced duplicate rejection, no application-role update/delete, and real API create/list/duplicate behavior.

## Confirmed high-priority residual gap: `users`

The 0062 migration grants `SELECT, INSERT, UPDATE, DELETE` on `public.users` to `karixo_runtime`. In the reviewed migration chain there is no later `REVOKE`/column-grant replacement or `ENABLE ROW LEVEL SECURITY` for this relation. The live-shaped disposable RLS test now queries the catalog and confirms: `relrowsecurity=false`, all four table privileges are effective, and a raw, unscoped runtime connection can enumerate account IDs before a signed user identity is installed.

Credentials were moved out of `users` by migration 0078, but the table still contains personal/contact and account-state data including phone, email, username, role, active/verified flags, and login/verification timestamps. Many APIs/services join this relation, so an RLS or column-grant change needs a call-chain and public-directory compatibility plan rather than a blanket one-line revoke. This is the next highest-priority remediation: inventory required user fields by call path, establish a safe public/staff projection, then move runtime access to owner/admin-scoped columns or narrow security-definer lookup functions and add disposable positive/negative tests before rollout.

## Remaining work and limits

- Forty-eight of the 89 baseline relations remain unmarked for RLS in the current access map. Several are reference data or have narrower function/column boundaries, but those exceptions are not all catalog-proven in this audit.
- Sensitive audit/moderation/trust tables and independently launched worker/identity/release paths still need a full per-relation effective-ACL and call-chain matrix, including every view, function, trigger owner, function `EXECUTE` grant, sequence, default privilege, and role membership in each deployment flavor.
- This pass remediated the Appeals boundary and created focused regression checks; it did not comprehensively harden all 89 relations or certify deployed grants. The broader access map remains manually reconciled and non-exhaustive for indirect/dynamic SQL.
