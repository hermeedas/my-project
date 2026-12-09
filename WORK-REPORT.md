> **سند تاریخی (پیش از مهاجرت نهایی به Runflare، ۲۰۲۶-۱۲):** سکوی مقصد نهایی Runflare است؛ [راهنمای Runflare](docs/RUNFLARE-DEPLOY-FA.md) و [تحویل نهایی](docs/FINAL-PRODUCTION-HANDOFF-FA.md) مرجع‌اند. اشاره‌های Gerdoo/گردو/Netlify در این سند وضعیت زمان نگارش را نشان می‌دهند و دستور فعلی نیستند.

# گزارش کار — بهبود پلتفرم کاریکسو

> Work report — Karixo platform hardening
> Branch `arena/01a00a9e-karixo-platform` · PR [#7](https://github.com/brainindezak/karixo-platform/pull/7) · 16 commits

Every change below was driven by a measurement taken against the real codebase,
a live PostgreSQL database, or the running server — not by inspection alone.
Where a bug is claimed, it was first reproduced; where a speedup is claimed, it
was timed before and after. Every fix is protected by a regression test, and
each new test was mutation-checked: the fix was reverted to confirm the test
actually fails.

---

## 1. Security

| Fix | What was wrong | Commit |
|---|---|---|
| OTP leak | An unauthenticated endpoint returned the OTP code in its response body — full account takeover from a phone number alone. | `3b6eb41` |
| Commission tampering | The commission endpoint accepted client-supplied rates without authentication. Rates are now server-authoritative with enforced transaction bounds. | `8327555` |
| Agent abuse | The public AI endpoints had no rate limit. Now 20/60s for search, 15/60s for support. | `78f243c` |
| Private pages | Sessionless requests reached private routes before any check ran. Now bounced at the edge to `/login?next=…`. | `d7f9449` |
| Hardcoded API key | The SMS.ir key was committed in source. Removed. | `b1ff694` |

**Audit:** all 44 mutating endpoints were probed unauthenticated. Only
`POST /api/auth/logout` responds without a session, which is intentional; it is
the single allowlisted entry in the invariant test.

> ⚠️ **Action required:** the SMS.ir key `vykNWm5P…` is still in git history from
> before this branch. Rotate it and set the new value only in Netlify env vars.

---

## 2. Correctness — three real bugs, each reproduced first

**Lost updates on the booking path** (`699b754`). Counters were read into
JavaScript, incremented, and written back. Under 50 concurrent updates, 46 were
silently lost — the final count was `4` instead of `50`. Fixed with SQL-side
increments and compare-and-swap transitions that return `409` on conflict.

**Active-booking limit was decorative** (`7b3c787`). The anti-abuse limit was
checked at the top of the handler and never again; slot generation, permission
checks and risk scoring all run before the insert. Against the running server
with the limit set to 3, **six simultaneous requests created six bookings**. The
count is now re-taken inside the write transaction under a per-user
`pg_advisory_xact_lock`. The same test after the fix: exactly three `201`s,
three `429`s, three rows.

**`?limit=abc` was an unauthenticated 500** (`16c9da4`). The clamp
`Math.min(50, Math.max(1, Number(x)))` looks defensive but returns `NaN` —
`Math.min`/`max` propagate it, and the `|| default` never fires because `"abc"`
is truthy. `LIMIT NaN` is a hard Postgres error. Replaced with finite-guarded
parsers across four endpoints.

---

## 3. Performance — measured, not estimated

| Change | Before | After | Gain |
|---|---:|---:|---:|
| Foreign-key indexes (`bba2ba4`) — offers by request | 36.96 ms | 0.05 ms | **711×** |
| Foreign-key indexes — requests by client | 10.19 ms | 0.06 ms | **162×** |
| Notification mark-all (`c69474e`) | 1070 ms | 13 ms | **82×** |
| Staff directory (`49d0b79`) | 91 ms | 10 ms | **9×** |

**57 unindexed foreign keys → 0** (indexes 164 → 221). Detection is now a
permanent test, so a new FK without an index fails the suite.

The notification fix also corrected a **user-visible bug**: the old code took the
newest 60 rows across all roles and *then* filtered by role, so a finance user
with 5 unread notifications saw `0`. Now filtered in SQL — verified live, `5/5`.

---

## 4. Resilience

**One slow query could take the whole site down** (`2446a53`). The pool is
capped at 10 connections and had no statement timeout, so any long query held a
slot until the client gave up. Measured: ten concurrent slow queries made every
other request wait **7 seconds**. With `statement_timeout` the wait drops to 2s
and runaway statements are cancelled server-side. Migrations use a separate
client, so long index builds are not capped — asserted by a test, since adding a
timeout there later would abort a migration halfway through.

**Data leak by omission** (`49d0b79`). The staff directory selected `*` and
stripped the password hash afterwards with `passwordHash: undefined` — which
works only because `JSON.stringify` drops undefined values, and which silently
starts leaking any sensitive column added later. Columns are now listed
explicitly, so the hash is never read at all.

---

## 5. Accessibility

**111 findings → 0** (`c91b2ac`, 45 files), now enforced as errors so
regressions fail the build. Fixed: nested interactive elements, unlabelled
controls, non-interactive click handlers, keyboard-inaccessible modals and
drawers (focus trap, scroll lock, Escape, focus restore).

---

## 6. Test infrastructure

The suite grew from 7 to **14 suites, all green**. The suites added here don't
assert that code contains certain strings — they reproduce each bug against a
live database first, so a passing test proves the protection works:

- **12. Concurrency safety** — proves lost updates happen, then proves the fix prevents them; proves the booking-limit bypass, then proves the lock closes it.
- **13. Input hardening** — proves the old clamp yields `NaN` and Postgres rejects it, fuzzes 19 hostile inputs, and **greps every API route** for the broken idiom.
- **14. Pool resilience** — saturates a real pool to reproduce starvation, then proves the timeout recovers it, reading the setting back with `show statement_timeout`.

The grep check in suite 13 earned its keep immediately: it caught
`explore/specialists/route.ts`, a call site I had missed by hand.

---

## 7. What I deliberately did not do

Honest negative results, so nobody repeats the work:

- **`optimizePackageImports`** — measured no-op here (323.3 KB gzip before and after). Reverted. Next 16 already applies it to the relevant packages.
- **`specialists/route.ts` pagination** — already guarded with `Number.isFinite`. Left alone.
- **Three remaining unbounded selects** (`permissions`, `roles`, `verification/review`) — bounded by design: a 22-row seed table, a join table, and per-specialist documents. Adding limits would be noise.
- **`drizzle-kit check`** is broken in this repo (misreads the config, demands AWS Data API params). Pre-existing; verify schema sync with a direct `pg_indexes` comparison instead.

---

## 8. Verification

Everything below is clean at `7b3c787`:

```
./node_modules/.bin/tsc --noEmit                      # no errors
npm run lint                                          # no warnings
npm test                                              # 14/14 suites green
set -a && . ./.env.local && set +a && npx next build  # compiles
```

The CI pipeline is parked at `ci/github-actions-ci.yml` because the GitHub App
lacks permission to write `.github/workflows/`. Activate it with:

```
git mv ci/github-actions-ci.yml .github/workflows/ci.yml
```

**Remaining recommendation:** rotate the leaked SMS.ir credential (§1). It is the
one issue found here that code changes alone cannot resolve.
