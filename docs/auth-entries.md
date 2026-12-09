# Separated authentication entries

Every audience signs in through **its own address**. There is no shared
catch-all login for staff: a private area and the screen that unlocks it belong
to the same audience. The single source of truth is
[`src/core/auth/entries.ts`](../src/core/auth/entries.ts).

| Entry key     | Login URL              | Accepted roles                                            | Credential            |
| ------------- | ---------------------- | --------------------------------------------------------- | --------------------- |
| `public`      | `/login`               | `client`, `specialist`                                    | phone + SMS OTP       |
| `admin`       | `/admin/login`         | `admin`, `super_admin`                                    | username + password (+ TOTP) |
| `super-admin` | `/super-admin/login`   | `super_admin`                                             | username + password (+ TOTP) |
| `moderator`   | `/moderator/login`     | `moderator`                                               | username + password (+ TOTP) |
| `finance`     | `/finance/login`       | `financial_manager`                                       | username + password (+ TOTP) |
| `support`     | `/support/desk/login`  | `support_agent`                                           | username + password (+ TOTP) |

**One role, one door.** Every organizational entry authenticates exactly the
audience that owns it; `/admin/login` additionally admits `super_admin`, which
owns the platform-wide panel. A staff member who opens someone else's entry is
refused *after* the password is proven and pointed at their own URL, so the
answer is never an account-existence oracle.

**One entry, one credential type.** An entry declares `credential` in the
registry and no endpoint accepts the other type: a phone number + SMS code can
never produce a staff session, and a password is never accepted on `/login`.

Role homes (unchanged): `/client/dashboard`, `/specialist/dashboard`,
`/moderator`, `/support/desk`, `/finance`, `/admin/dashboard`, `/super-admin`.

## The public entry

`/login` is client + specialist only, with the **phone → OTP** flow it always
had. The "ورود با کلید عبور" (passkey) button was removed from this screen:
passkeys are a staff credential (`WEB_AUTHN_STAFF_ROLES = admin, super_admin`),
so offering the ceremony to the public audience was dead UI at best.

## The organizational entries

Staff authenticate with **username + password** (see
[`docs/staff-auth.md`](./staff-auth.md)):

* `POST /api/auth/staff/login` is the only endpoint that mints a staff session;
* `POST /api/auth/otp/request` and `/otp/verify` answer
  `403 PASSWORD_LOGIN_REQUIRED` on an organizational entry, before any SMS or
  challenge work;
* `POST /api/auth/recovery/verify` does the same — a phone-based fallback must
  never be a password bypass;
* the passkey *login* endpoints are disabled unless `STAFF_PASSKEY_LOGIN=true`;
  WebAuthn remains the phishing-resistant step-up factor for sensitive actions.

## What the server enforces

Client-side routing is a convenience. The boundary is server-side:

1. **`POST /api/auth/otp/verify`** takes an `entry` key (missing → `public`).
   A password entry is refused outright (`403 PASSWORD_LOGIN_REQUIRED`), and
   after the OTP is verified `entryAllowsRole(entry, user.role)` is checked.
   * A staff account on the public entry → `403 WRONG_ENTRY` +
     `loginPath` pointing at its own entry.
   * A client/specialist on a staff entry → `403 WRONG_ENTRY` +
     `loginPath: "/login"`.
   * No session row and no cookie are created on a wrong entry.
   * The check runs *after* OTP verification, so it is never a
     "does this phone belong to staff?" oracle.
2. **`POST /api/auth/staff/login`** refuses any entry that is not an
   organizational one (`403 WRONG_ENTRY`) and then requires
   `entryAllowsRole(entry, user.role)` after the password has been proven.
   **Passkey login** (`/api/auth/webauthn/login/*`) is gated behind
   `STAFF_PASSKEY_LOGIN=true` and, when enabled, still refuses the public entry.
3. **`POST /api/auth/recovery/verify`** applies the same pairing, but only after
   a recovery code has actually been proven (so it cannot be used to enumerate
   staff phones).
4. **Registration** is rejected on every staff entry before the OTP challenge is
   touched — organizational entries never mint identities.
5. **Staff TOTP** (`requireStaffTotp`) still applies on every entry: an enrolled
   staff member must present their second factor.

## Navigation

* `src/proxy.ts` — guests opening a private page are redirected to the entry
  that owns it (`/admin/*` → `/admin/login?next=…`), and login screens are
  exempted first so `/admin/login` can never be bounced by its own `/admin`
  prefix. The proxy still only checks cookie *presence*.
* `src/app/api/_lib/page-guard.ts` — the DB-backed server guard takes the entry
  key and preserves `?next=` (forwarded by the proxy in `x-karixo-path` and
  sanitized before use).
* `src/components/auth/RouteGuard.tsx` — client defense-in-depth uses the same
  table.
* A person who authenticates on the wrong entry is moved (server-supplied
  `loginPath`) to the correct screen; a public-account phone is carried over as
  a pre-fill, a staff username is carried over the same way.
* `RolePanelShell` logout revokes the session and returns to the *role's* entry.

## Route groups

The panel pages were moved into route groups so their login screens can live
outside the guard while keeping the exact URLs:

```
src/app/admin/(panel)/...      → /admin/**
src/app/admin/login/...        → /admin/login   (outside the guard)
```

Same for `super-admin`, `moderator`, `finance` and `support/desk`. No URL
changed.

## Adding a new entry

1. Add the definition to `AUTH_ENTRIES` + `ROLE_ENTRY` (and, if it guards an
   area, `PRIVATE_AREA_ENTRIES`) in `src/core/auth/entries.ts`.
2. Add `app/<area>/login/{page,layout}.tsx` rendering
   `<StaffLoginScreen entryKey="…" />` (and host the panel in a `(panel)` group).
3. Pass the entry key to `requireServerPageRole(ALLOWED, "…")` in that area's
   layout.
4. Add the area to `proxy.ts`'s `matcher`.
5. `src/tests/auth-entries.test.ts` (suite 54) will fail until all of the above
   is consistent — that is the point.
