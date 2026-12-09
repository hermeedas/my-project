import dns from 'node:dns/promises';
import net from 'node:net';
import { managedPgConfig, privateNetworkPgConfig } from './managed-postgres.mjs';

// Runflare's internal service DNS name is the only plaintext provisioning
// endpoint approved for this application. The name check prevents use of the
// public Remote endpoint; DNS results are independently checked and the chosen
// private address is pinned into the client config to avoid a second lookup.
const RUNFLARE_INTERNAL_DATABASE_HOST = 'karixo-db-eep-service';

const privateNetworks = new net.BlockList();
privateNetworks.addSubnet('10.0.0.0', 8, 'ipv4');
privateNetworks.addSubnet('172.16.0.0', 12, 'ipv4');
privateNetworks.addSubnet('192.168.0.0', 16, 'ipv4');
privateNetworks.addSubnet('fc00::', 7, 'ipv6');

function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 0) return false;
  return privateNetworks.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function target(raw) {
  const parsed = new URL(raw);
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase(),
    port: Number(parsed.port || 5432),
    database: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username),
  };
}

/**
 * Construct the single migration connection used for RLS-key provisioning.
 * DATABASE_SSL is explicit and applies consistently to both DSNs.
 * `lookup` is injectable so network-boundary decisions remain unit-testable.
 */
export async function rlsProvisioningPgConfig(env = process.env, lookup = dns.lookup) {
  const migrationUrl = env.MIGRATION_DATABASE_URL;
  const runtimeUrl = env.DATABASE_URL;
  const sslMode = (env.DATABASE_SSL ?? '').trim().toLowerCase();
  if (!migrationUrl || !runtimeUrl || !['verify-full', 'disable'].includes(sslMode)) {
    throw new Error('PROVISIONING_DATABASE_POLICY_REQUIRED');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('VERIFIED_DATABASE_TLS_REQUIRED');
  }

  let migrationTarget;
  let runtimeTarget;
  let config;
  try {
    migrationTarget = target(migrationUrl);
    runtimeTarget = target(runtimeUrl);
    if (sslMode === 'verify-full') {
      config = managedPgConfig(migrationUrl);
      managedPgConfig(runtimeUrl);
    } else {
      if (env.NODE_ENV !== 'production') throw new Error('PRIVATE_PROVISIONING_REQUIRES_PRODUCTION');
      if (migrationTarget.host !== RUNFLARE_INTERNAL_DATABASE_HOST ||
          runtimeTarget.host !== RUNFLARE_INTERNAL_DATABASE_HOST ||
          migrationTarget.port !== 5432 || runtimeTarget.port !== 5432) {
        throw new Error('PRIVATE_PROVISIONING_ENDPOINT_NOT_APPROVED');
      }
      config = privateNetworkPgConfig(migrationUrl);
      privateNetworkPgConfig(runtimeUrl);
    }
  } catch {
    throw new Error('PROVISIONING_DATABASE_CONFIGURATION_REJECTED');
  }

  if (migrationTarget.user !== 'karixo_migrator' || runtimeTarget.user !== 'karixo_runtime' ||
      migrationTarget.host !== runtimeTarget.host || migrationTarget.port !== runtimeTarget.port ||
      migrationTarget.database !== runtimeTarget.database) {
    throw new Error('PROVISIONING_DATABASE_ROLE_OR_TARGET_CONTRACT_FAILED');
  }

  if (sslMode === 'disable') {
    let addresses;
    try {
      addresses = await lookup(migrationTarget.host, { all: true, verbatim: true });
    } catch {
      throw new Error('PRIVATE_PROVISIONING_ENDPOINT_NOT_PRIVATE');
    }
    if (!Array.isArray(addresses) || addresses.length === 0 ||
        addresses.some(({ address }) => !isPrivateAddress(address))) {
      throw new Error('PRIVATE_PROVISIONING_ENDPOINT_NOT_PRIVATE');
    }
    // Connect to the address we checked, not the hostname, so the socket cannot
    // trigger a second DNS lookup with a different (possibly public) answer.
    config.host = addresses[0].address;
  }

  return config;
}
