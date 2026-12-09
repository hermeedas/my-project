# Organizational authentication: username + password

This document describes how **staff** (organizational) accounts authenticate on
Karixo. It is the companion to [`docs/auth-entries.md`](./auth-entries.md),
which covers the per-audience login addresses.

## The two credential worlds

| Audience | Entry | Credential | Second factor |
| --- | --- | --- | --- |
| Clients & specialists | `/login` | phone number + SMS code | — |
| Staff | `/admin/login`, `/super-admin/login`, `/moderator/login`, `/finance/login`, `/support/desk/login` | **username + password** | TOTP (mandatory once enrolled) |

A phone number can never produce a staff session and a password is never
accepted on the public screen. This is enforced in five places, not one:

| Endpoint | Behaviour with the wrong credential type |
| --- | --- |
| `POST /api/auth/staff/login` | `403 WRONG_ENTRY` unless `entry` is an organizational entry |
| `POST /api/auth/otp/request` | `403 PASSWORD_LOGIN_REQUIRED` on an organizational entry (no SMS is sent) |
| `POST /api/auth/otp/verify` | `403 PASSWORD_LOGIN_REQUIRED` on an organizational entry (before the challenge is touched); a staff role is also refused on the public entry |
| `POST /api/auth/recovery/verify` | `403 PASSWORD_LOGIN_REQUIRED` — a recovery code must never be a password bypass |
| `POST /api/auth/webauthn/login/*` | `403 PASSWORD_LOGIN_REQUIRED` unless `STAFF_PASSKEY_LOGIN=true` |

## Where the credential lives

`users` remains the **single authentication subject**: sessions are keyed to
`users.id`, the page guard resolves `users`, and every permission is derived
from `users.role`. Adding a second identity table (`system_users`) for logins
would have meant two sources of truth for "is this person still allowed in?".

So a staff member is a **pair of rows**:

```
users                       system_users
─────────────────────────   ────────────────────────────────
id            (text, PK)  ← user_id (unique, FK, ON DELETE SET NULL)
username      (unique)      role_id → roles
password_hash (scrypt)      status / is_active / suspended_*
role          (staff enum)  must_reset_password / forced_logout_at
must_change_password        (organizational profile + audit target)
failed_login_attempts
locked_until
```

Every panel mutation writes through to the `users` row **inside the same
transaction**, so "disabled in the panel" and "cannot log in" are the same
statement. `src/app/api/admin/system-users/[id]/route.ts` and
`src/services/auth/staff-provisioning.ts` are the only writers.

### Password storage

```
scrypt$1$<N>$<r>$<p>$<base64 salt>$<base64 derived key>
N=32768, r=8, p=1, salt=16 random bytes, key=64 bytes
```

* **scrypt** (memory-hard, Node core — no native build, no supply-chain surface).
* Parameters live inside the verifier, so the cost can be raised later; an old
  verifier is re-hashed transparently on the next successful login
  (`passwordNeedsRehash`).
* A **server-side pepper** (`AUTH_PASSWORD_PEPPER`, HMAC-SHA256) is applied
  before hashing: a stolen database dump alone is not enough to run an offline
  attack. In production a missing pepper is a hard error (fail-closed) rather
  than a silent downgrade.
* Comparison uses `timingSafeEqual`; there is no early-exit byte comparison.
* **Unknown user, wrong password, locked account and disabled account all run
  the same scrypt work** (a real dummy verifier is used when there is no row)
  and return the identical `401 INVALID_CREDENTIALS`.

Helper: `node scripts/hash-password.mjs` (or `npm run hash-password`) prints a
verifier for `SUPER_ADMIN_PASSWORD_HASH` without ever writing the plaintext.

## The first super admin comes from the environment

```
SUPER_ADMIN_USERNAME         required     canonical username (lower-case ascii)
SUPER_ADMIN_PASSWORD_HASH    preferred    a scrypt verifier
SUPER_ADMIN_PASSWORD         alternative  plaintext, hashed on first use
SUPER_ADMIN_PHONE            optional     profile/contact only — NOT a login path
SUPER_ADMIN_FIRST_NAME       optional
SUPER_ADMIN_LAST_NAME        optional
```

`ensureSuperAdminFromEnv()` (in `src/services/auth/super-admin-bootstrap.ts`)
runs once per instance, inside a Postgres advisory-lock transaction:

* looks up the account **by username**, then adopts the oldest existing
  `super_admin`, and only then creates one;
* re-asserts `role = super_admin`, `is_active = true`, `deleted_at = null`,
  `suspended_at = null` on every run, so a half-broken row cannot keep a
  demoted account alive;
* keeps the `system_users` profile row in sync;
* never logs or returns the password;
* when the env pair is absent, it does nothing (deployments that provision staff
  through the panel do not need it).

The environment is **authoritative**: with `SUPER_ADMIN_PASSWORD` set, the
plaintext is re-hashed on every process start, so a panel-side change to that
account cannot survive a restart. That is intentional — it is the break-glass
account.

## Provisioning the rest of the staff from the panel

`/admin/(panel)/system-users` lists every organizational account and lets a
super admin:

* create an account with **role + username + password** (server generates or
  the operator types it; a strength meter and a generator are provided);
* rename the username, change the role, edit name/email;
* set a new password (invalidates every session immediately) and optionally
  force a change on next login;
* unlock a locked account, force a logout, suspend, deactivate, soft delete.

Server-side rules (never the UI):

| Rule | Why |
| --- | --- |
| `super_admin` cannot be created or modified from the panel | it exists only through the environment; a compromised admin session must not be able to mint a new root |
| a caller may not grant a role above their own; only `super_admin` may create an `admin` | no horizontal escalation through the staff screen |
| a phone number that already belongs to a **public** account cannot be used to create a staff account | stops "promote a client to admin" attacks |
| every write requires `staff.manage` **and** a fresh second factor (`requireRecentStepUp`) | a stolen cookie alone cannot re-credential an account |
| deleting a staff member sets `username = NULL`, `password_hash = NULL`, `is_active = false`, `deleted_at = now` and revokes sessions | the row (and its audit trail) stays, the credential does not |
| every action is written to `admin_activity_logs` (`recordAudit`, module `staff`) | accountability |

## Login flow (staff)

1. `POST /api/auth/staff/login` with `{ username, password, entry, totp?, next? }`.
2. Entry must be organizational (`403 WRONG_ENTRY` otherwise).
3. Two throttles are consumed **before any work**: per IP
   (`staffLoginIp`, 12/5 min) and per username (`staffLoginUser`, 6/5 min),
   both durable in production.
4. `authenticateStaff()`:
   * account lockout check (`failed_login_attempts` / `locked_until`, 5 failures
     → 15 min; a correct password does **not** bypass an active lock);
   * role must be a staff role;
   * scrypt verification;
   * on failure the attempt counter is incremented (durable, so rotating IPs
     does not reset it);
   * on success the counter is cleared, `last_login_at` is written and the
     verifier is upgraded if the parameters changed.
5. Entry/role pairing is re-checked (`WRONG_ENTRY` + the correct `loginPath`),
   now that the credential is proven — never before, so it is not an oracle.
6. TOTP gate (`requireStaffTotp`): an enrolled account always needs a code; with
   `STAFF_TOTP_REQUIRED=true` an un-enrolled account cannot log in at all.
7. **Session regeneration**: a session cookie presented with the request is
   revoked first, then a new session row + HttpOnly cookie is issued (no session
   fixation).
8. The destination is resolved by the server (`resolveAuthRedirectPath`); a
   forced password change overrides it with `/admin/account/password`.

## Self-service password change

`POST /api/auth/staff/password` requires the **current** password (a hijacked
session alone cannot take the account over), applies the same policy, revokes
every session, and issues a fresh one to the device that performed the change.
`/admin/account/password` lives **outside** the `(panel)` route group on purpose:
the panel redirects a staff member there while a password change is pending, so
the page must not apply that redirect itself. Its own layout still requires a
database-validated session for one of the five staff roles.

## Password policy

Enforced by `src/core/auth/staff-credentials.ts` — the same module the browser
uses for live validation, so the UI can never disagree with the server:

* 12–128 characters;
* at least three of: lower-case, upper-case, digit, symbol;
* must not contain the username (with or without separators) or the person's
  name;
* rejected if it is in the common-password list or a single repeated character;
* usernames: 3–32 characters, `[a-z0-9._-]`, canonicalised with NFKC +
  lower-case, never all digits (that is a phone number), never mixed-script.

## Operations runbook

**First deploy**

```bash
# 1. generate the pepper once and store it in the host's env
openssl rand -hex 32                      # → AUTH_PASSWORD_PEPPER

# 2. generate the super-admin verifier (with the SAME pepper exported)
AUTH_PASSWORD_PEPPER='…' npm run hash-password
#    → scrypt$1$32768$8$1$…   paste into SUPER_ADMIN_PASSWORD_HASH

# 3. set SUPER_ADMIN_USERNAME + SUPER_ADMIN_PASSWORD_HASH, deploy.
#    The account is created on the first staff login (or first request that
#    calls ensureSuperAdminFromEnv).

# 4. log in at /super-admin/login, open /admin/system-users and create the
#    rest of the staff: role + username + password.
```

**Someone is locked out** → `/admin/system-users` → «رفع قفل».

**A password leaked** → the same screen → «رمز عبور» → set a new one (every
session dies immediately). For the super admin, rotate
`SUPER_ADMIN_PASSWORD_HASH` in the hosting environment and restart.

**Never rotate `AUTH_PASSWORD_PEPPER` casually** — it invalidates every stored
verifier. Rotate it only together with a forced re-credentialing of every staff
account.

## Threat model summary

| Threat | Mitigation |
| --- | --- |
| Offline cracking of a database dump | scrypt (memory-hard) + per-user salt + server-side pepper |
| Username enumeration | identical response, identical work, identical timing for unknown users |
| Online brute force / credential stuffing | per-IP + per-username throttles + durable per-account lockout |
| Session fixation | presented cookie revoked, new session minted on every login |
| Stolen cookie re-credentialing an account | current password required; step-up required for panel resets |
| Public account promoted to staff | phone collision with a non-staff identity is refused |
| Privilege escalation through the panel | role-rank rule + super-admin immutability + `staff.manage` + step-up |
| Phone/SMS used to bypass the password | OTP, recovery and passkey login are all refused on organizational entries |
| Entry mix-up (staff on the public screen, client on a staff screen) | per-entry `credential` + `entryAllowsRole` enforced server-side |

## Files

| File | Role |
| --- | --- |
| `src/core/auth/staff-credentials.ts` | username/password policy + generator (isomorphic, no `node:`) |
| `src/core/security/password.ts` | scrypt hashing/verification, pepper, constant-time compare (node-only) |
| `src/services/auth/staff-auth-service.ts` | authenticate + lockout ledger + credential preparation |
| `src/services/auth/super-admin-bootstrap.ts` | env-defined super admin (idempotent) |
| `src/core/auth/super-admin-env.ts` | env contract, pure and testable |
| `src/services/auth/staff-provisioning.ts` | create / re-credential / retire staff pairs |
| `src/app/api/auth/staff/login/route.ts` | the only staff session endpoint |
| `src/app/api/auth/staff/password/route.ts` | self-service password change |
| `src/app/api/admin/system-users/**` | panel API (list, create, patch, delete, activity) |
| `src/components/auth/StaffLoginScreen.tsx` | the five organizational login screens |
| `src/db/ensure-auth-schema.ts` / `drizzle/0036_*` | schema (self-heal + migration) |
| `src/tests/staff-password-auth.test.ts` | suite 62 — policy, hashing, env, route guarantees |
| `e2e/staff-entries.spec.ts` | Playwright: the five staff doors + the public door |
