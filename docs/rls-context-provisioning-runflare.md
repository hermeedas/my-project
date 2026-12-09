# Provisioning the RLS context key on Runflare

The key provisioning utility uses the same explicit database transport policy as the application. It does not require TLS certificates when the approved Runflare internal database endpoint is selected, and it never retries a failed TLS connection as plaintext.

## Required Runflare settings for the internal database

Set these values in the protected environment used for the one-off provisioning command:

- `NODE_ENV=production`
- `DATABASE_SSL=disable`
- `MIGRATION_DATABASE_URL`: the internal Runflare service hostname `karixo-db-eep-service`, port `5432`, the production database, and the `karixo_migrator` credentials.
- `DATABASE_URL`: the same internal hostname, port, and database, but the separate `karixo_runtime` credentials.
- `DATABASE_RLS_CONTEXT_SECRET`: the existing secret-manager value containing exactly 64 hexadecimal characters (256 bits).
- `RLS_KEY_PROVISION_CONFIRM=YES`: the existing one-shot operator confirmation.

For both DSNs, either omit the `sslmode` query parameter or set it to `sslmode=disable`. Do not use the Remote endpoint or a public hostname with `DATABASE_SSL=disable`. The script requires the exact approved internal service name, confirms that DNS returns only private IPv4/IPv6 addresses, and connects to one of the checked IP addresses directly. This prevents a second DNS lookup from changing the destination between validation and connection. Localhost, link-local, public, mixed public/private, and non-IP DNS results are rejected.

The username in each DSN is checked: the migration DSN must use `karixo_migrator`, and the runtime DSN must use `karixo_runtime`. Both DSNs must identify the same database target. The provisioning connection uses only the migration role; the runtime DSN is validated but never used to write the key. The existing database ownership, privilege and postcondition checks remain unchanged.

## TLS mode

`DATABASE_SSL=verify-full` remains supported. In that mode, both DSNs are validated using `managedPgConfig()` with certificate-chain and hostname verification. A TLS or CA failure is returned as a failure; the script does not fall back to `disable`.

`DATABASE_SSL=disable` is accepted for provisioning only when `NODE_ENV=production`, both DSNs use the approved internal service name, and all resolved addresses are private. It configures `ssl: false`; no CA file or `NODE_EXTRA_CA_CERTS` is required. This is an explicit private-network transport choice, not encrypted transport. Do not use it outside the trusted Runflare private database network.

Any other `DATABASE_SSL` value is refused. `NODE_TLS_REJECT_UNAUTHORIZED=0` is refused in either mode. URL query parameters cannot override the selected mode: under `disable`, only omitted `sslmode` or `sslmode=disable` is accepted; under `verify-full`, only omitted `sslmode` or `sslmode=verify-full` is accepted.

## Key handling and RLS controls

Generate and retain the 256-bit secret through the approved secret manager. Pass it to the one-off process through its environment without printing it. The utility sends the key as a bound query parameter within a transaction; it never places the secret in SQL text, command arguments, or logs. It retains the `karixo_migrator`/`karixo_runtime` split, validates role ownership and grants, checks that runtime cannot read or update the private signing-key table, and confirms the stored key length and grants before commit. A different already-provisioned key still requires the existing explicit rotation approvals; do not use those flags to work around an unexpected mismatch.

This setting change does not run the utility, create or rotate a key, run a migration, or deploy the application. Those remain separate operator actions requiring the normal production approvals.
