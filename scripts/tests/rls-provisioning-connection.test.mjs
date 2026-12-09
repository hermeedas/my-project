import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rlsProvisioningPgConfig } from '../rls-provisioning-connection.mjs';

const internalHost = 'karixo-db-eep-service';
const privateLookup = async (host, options) => {
  assert.equal(host, internalHost);
  assert.deepEqual(options, { all: true, verbatim: true });
  return [{ address: '10.42.0.17', family: 4 }];
};
const privateEnv = (extra = {}) => ({
  NODE_ENV: 'production',
  DATABASE_SSL: 'disable',
  DATABASE_URL: `postgresql://karixo_runtime:runtime-pass@${internalHost}:5432/karixo?sslmode=disable`,
  MIGRATION_DATABASE_URL: `postgresql://karixo_migrator:migration-pass@${internalHost}:5432/karixo?sslmode=disable`,
  ...extra,
});

test('private Runflare provisioning opts out of TLS only for the approved internal host and private DNS answers', async () => {
  const config = await rlsProvisioningPgConfig(privateEnv(), privateLookup);
  assert.equal(config.host, '10.42.0.17'); // address is pinned after the private-range check
  assert.equal(config.ssl, false);
  assert.equal(config.user, 'karixo_migrator');
  assert.equal(config.password, 'migration-pass');
});

test('private provisioning needs no CA file or NODE_EXTRA_CA_CERTS', async () => {
  const env = privateEnv();
  delete env.NODE_EXTRA_CA_CERTS;
  const config = await rlsProvisioningPgConfig(env, privateLookup);
  assert.equal(config.ssl, false);
});

test('verify-full keeps CA and hostname verification enabled and does not resolve or downgrade', async () => {
  const env = privateEnv({
    DATABASE_SSL: 'verify-full',
    DATABASE_URL: `postgresql://karixo_runtime:runtime-pass@${internalHost}:5432/karixo?sslmode=verify-full`,
    MIGRATION_DATABASE_URL: `postgresql://karixo_migrator:migration-pass@${internalHost}:5432/karixo?sslmode=verify-full`,
  });
  const config = await rlsProvisioningPgConfig(env, async () => {
    throw new Error('verify-full must not use the private-network resolver');
  });
  assert.equal(config.host, internalHost);
  assert.equal(config.ssl.rejectUnauthorized, true);
});

test('disable is rejected outside Production', async () => {
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({ NODE_ENV: 'development' }), privateLookup),
    /PROVISIONING_DATABASE_CONFIGURATION_REJECTED/,
  );
});

test('disable rejects the Remote hostname and unapproved ports even if DNS is private', async () => {
  const remoteEnv = privateEnv({
    DATABASE_URL: 'postgresql://karixo_runtime:runtime-pass@karixo-db-karixo.runflare.cloud:5432/karixo?sslmode=disable',
    MIGRATION_DATABASE_URL: 'postgresql://karixo_migrator:migration-pass@karixo-db-karixo.runflare.cloud:5432/karixo?sslmode=disable',
  });
  await assert.rejects(rlsProvisioningPgConfig(remoteEnv, privateLookup), /PROVISIONING_DATABASE_CONFIGURATION_REJECTED/);

  const wrongPortEnv = privateEnv({
    DATABASE_URL: `postgresql://karixo_runtime:runtime-pass@${internalHost}:5433/karixo?sslmode=disable`,
    MIGRATION_DATABASE_URL: `postgresql://karixo_migrator:migration-pass@${internalHost}:5433/karixo?sslmode=disable`,
  });
  await assert.rejects(rlsProvisioningPgConfig(wrongPortEnv, privateLookup), /PROVISIONING_DATABASE_CONFIGURATION_REJECTED/);
});

test('disable accepts private IPv6 ULA and rejects public, mixed, and non-IP DNS answers', async () => {
  const ipv6 = await rlsProvisioningPgConfig(privateEnv(), async () => [
    { address: 'fd12:3456:789a::17', family: 6 },
  ]);
  assert.equal(ipv6.host, 'fd12:3456:789a::17');
  assert.equal(ipv6.ssl, false);

  for (const answers of [
    [{ address: '198.51.100.8', family: 4 }],
    [{ address: '10.42.0.17', family: 4 }, { address: '2001:db8::8', family: 6 }],
    [{ address: 'not-an-ip', family: 0 }],
  ]) {
    await assert.rejects(
      rlsProvisioningPgConfig(privateEnv(), async () => answers),
      /PRIVATE_PROVISIONING_ENDPOINT_NOT_PRIVATE/,
    );
  }
});

test('both DSNs must agree on sslmode and retain distinct roles on one target', async () => {
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({
      DATABASE_URL: `postgresql://karixo_runtime:runtime-pass@${internalHost}:5432/karixo?sslmode=verify-full`,
    }), privateLookup),
    /PROVISIONING_DATABASE_CONFIGURATION_REJECTED/,
  );
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({
      DATABASE_SSL: 'verify-full',
      DATABASE_URL: `postgresql://karixo_runtime:runtime-pass@${internalHost}:5432/karixo?sslmode=disable`,
      MIGRATION_DATABASE_URL: `postgresql://karixo_migrator:migration-pass@${internalHost}:5432/karixo?sslmode=disable`,
    }), privateLookup),
    /PROVISIONING_DATABASE_CONFIGURATION_REJECTED/,
  );
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({
      DATABASE_URL: `postgresql://karixo_migrator:runtime-pass@${internalHost}:5432/karixo?sslmode=disable`,
    }), privateLookup),
    /PROVISIONING_DATABASE_ROLE_OR_TARGET_CONTRACT_FAILED/,
  );
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({
      MIGRATION_DATABASE_URL: `postgresql://karixo_migrator:migration-pass@${internalHost}:5432/another-db?sslmode=disable`,
    }), privateLookup),
    /PROVISIONING_DATABASE_ROLE_OR_TARGET_CONTRACT_FAILED/,
  );
});

test('NODE_TLS_REJECT_UNAUTHORIZED=0 remains refused and is never a downgrade signal', async () => {
  await assert.rejects(
    rlsProvisioningPgConfig(privateEnv({ NODE_TLS_REJECT_UNAUTHORIZED: '0' }), privateLookup),
    /VERIFIED_DATABASE_TLS_REQUIRED/,
  );
});

test('provisioning refusal output does not disclose DSNs, credentials, or RLS secret', () => {
  const runtimeUrl = `postgresql://karixo_runtime:runtime-never-log@${internalHost}:5432/karixo`;
  const migrationUrl = `postgresql://karixo_migrator:migration-never-log@${internalHost}:5432/karixo`;
  const secret = 'a'.repeat(64);
  const result = spawnSync(process.execPath, ['scripts/provision-rls-context-key.mjs'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_SSL: 'disable',
      DATABASE_URL: runtimeUrl,
      MIGRATION_DATABASE_URL: migrationUrl,
      DATABASE_RLS_CONTEXT_SECRET: secret,
      RLS_KEY_PROVISION_CONFIRM: 'NO',
    },
  });
  const output = `${result.stdout}${result.stderr}`;
  assert.equal(result.status, 2);
  for (const sensitive of [runtimeUrl, migrationUrl, 'runtime-never-log', 'migration-never-log', secret]) {
    assert.equal(output.includes(sensitive), false);
  }
});
