# CI template — owner activation required

`github-actions-ci.yml` remains a reviewable **inactive** template (not in `.github/workflows/`). The integration that previously prepared this repository did not have permission to create workflows. A repository owner must review the template, activate it and subscribe branch protection to the required checks. It does not deploy or promote any migration.

- **Quality:** typecheck, ESLint, focused offline/script tests, then a production-mode build with an unreachable private Unix socket.
- **PostgreSQL active:** current migration journal and local seed, without pending DDL or mirror repair. This is the release-facing schema check. Known index/RBAC drift remains red until owners approve the changes; do not change a required active check to candidate.
- **PostgreSQL candidate:** same starting state in a disposable clone, plus the schema-health candidate (tested twice) and RBAC mirror sync. This validates proposals, not the deployed schema. Financial candidates are not installed in this mode.
- **PostgreSQL disposable/recovery:** guarded disposable tests, and the synthetic WAL/object recovery drill, respectively.
- **Browser:** built loopback-only application, mock providers, disposable database and real Chromium. No deployed or persistent test identities.

See [the local acceptance runbook](../docs/local-acceptance-fa.md) for reproduction, current observed results and separately blocked staging checks. Template activation and a successful run in GitHub remain unverified.
