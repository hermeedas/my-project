// Shared by the explicit managed migration, the release steps and the web
// runtime pool. Two connection policies exist; the default is the strict one.
//
// 1. MANAGED policy (`managedPgConfig`; `DATABASE_SSL=verify-full` or unset):
//    a direct, certificate-verified PG connection (add a trusted CA via
//    NODE_EXTRA_CA_CERTS).
//    TLS contract (fail-closed):
//      • The server certificate must chain to a trusted CA
//        (`rejectUnauthorized: true`, CA via NODE_EXTRA_CA_CERTS or the system
//        store) — verification is never disabled, here or by an env flag.
//      • `sslmode=verify-full` is the only accepted mode.
//      • Hostname verification is delegated to the driver's default check against
//        the host actually connected to. The previous implementation forced the
//        check against the *configured* hostname, which breaks any topology where
//        the certificate is issued for the Service/DNS name while the pod
//        connects to a resolved IP (Kubernetes), and it replaced the driver's
//        verification with a re-implementation. Both are removed deliberately:
//        do not reintroduce a custom `checkServerIdentity` here.
//
// 2. PRIVATE-NETWORK policy (`privateNetworkPgConfig`; ONLY with an explicit
//    `DATABASE_SSL=disable`): for a PostgreSQL inside the platform's private
//    network whose server TLS is turned off (Runflare's internal DB service:
//    `SHOW ssl` = off, no server certificate on the server). The connection is
//    plaintext because the server offers no TLS to verify — verification is
//    never faked or weakened here: `rejectUnauthorized` is never set to false,
//    `NODE_TLS_REJECT_UNAUTHORIZED=0` stays refused, and the URL must agree
//    (`sslmode=disable` or absent). A URL that demands TLS under this gate, or
//    a gate that contradicts the URL, is refused before any socket. Never point
//    a deployment at a public host with this policy; the operator owns that
//    network boundary and it must be a private one.
export function managedPgConfig(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("Invalid DATABASE_URL");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port ? Number(url.port) : 5432;
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !host || /[%/\\,]/.test(host) ||
      !user || !database || /[\0/]/.test(database) || user.includes("\0") || url.hash || port < 1) {
    throw new Error("DATABASE_URL must specify one PostgreSQL host, role and database");
  }
  // No URI query parameter may override the reviewed target or TLS policy.
  // Pass discrete fields to pg rather than re-parsing an untrusted URI there.
  const accepted = new Set(["sslmode", "application_name"]);
  for (const key of url.searchParams.keys()) {
    if (!accepted.has(key) || url.searchParams.getAll(key).length !== 1) {
      throw new Error("Unsupported or repeated managed PostgreSQL URL parameter");
    }
  }
  const sslMode = url.searchParams.get("sslmode");
  if (sslMode !== null && sslMode !== "verify-full") {
    throw new Error("Managed migrations require sslmode=verify-full or no sslmode override");
  }
  return {
    host, port, database, user,
    password: decodeURIComponent(url.password) || undefined,
    application_name: url.searchParams.get("application_name") ?? undefined,
    // CA-trusted connection; hostname verification stays the driver default.
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
  };
}

// Explicit private-network opt-in (DATABASE_SSL=disable): same reviewed target
// grammar as the managed policy, but for a server that offers no TLS at all.
// `ssl: false` states the honest truth (there is nothing to verify); it is
// never a way to switch verification off on a server that does speak TLS —
// such a URL (sslmode=verify-full/require/...) is refused by this function.
export function privateNetworkPgConfig(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("Invalid DATABASE_URL");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port ? Number(url.port) : 5432;
  const database = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !host || /[%/\\,]/.test(host) ||
      !user || !database || /[\0/]/.test(database) || user.includes("\0") || url.hash || port < 1) {
    throw new Error("DATABASE_URL must specify one PostgreSQL host, role and database");
  }
  // Same parameter policy as the managed path: no URI field may override the
  // reviewed target, and the plaintext choice is made once, not twice.
  const accepted = new Set(["sslmode", "application_name"]);
  for (const key of url.searchParams.keys()) {
    if (!accepted.has(key) || url.searchParams.getAll(key).length !== 1) {
      throw new Error("Unsupported or repeated private-network PostgreSQL URL parameter");
    }
  }
  const sslMode = url.searchParams.get("sslmode");
  if (sslMode !== null && sslMode !== "disable") {
    throw new Error("Private-network PostgreSQL connections require sslmode=disable or no sslmode override");
  }
  return {
    host, port, database, user,
    password: decodeURIComponent(url.password) || undefined,
    application_name: url.searchParams.get("application_name") ?? undefined,
    // The server has TLS off; claiming otherwise would be a forgery.
    ssl: false,
    connectionTimeoutMillis: 10_000,
  };
}

export function safePgCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,24}$/.test(error.code) ? error.code : "unavailable";
}

// Default migrate is development only. pg URL query fields can override host
// or TLS, so never forward a connection string or unchecked PG* overrides.
export function localPgConfig(value) {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !["localhost", "127.0.0.1", "::1"].includes(host) ||
      !url.username || !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.hash) throw new Error("INVALID_LOCAL_DATABASE");
  const allowed = new Set(["host", "sslmode"]);
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw new Error("INVALID_LOCAL_DATABASE_PARAMETER");
  }
  const socket = url.searchParams.get("host");
  const sslmode = url.searchParams.get("sslmode");
  if ((socket !== null && (!/^\/[a-zA-Z0-9_./-]+$/.test(socket) || socket.split("/").includes(".."))) ||
      (sslmode !== null && sslmode !== "disable")) throw new Error("INVALID_LOCAL_DATABASE_PARAMETER");
  return {
    host: socket ?? (host === "localhost" ? "127.0.0.1" : host),
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: url.pathname.slice(1), ssl: false, connectionTimeoutMillis: 10_000,
  };
}

// Runtime and legacy operator tooling share the same verified remote policy.
// Two explicit opt-outs of verified TLS exist, and both must be deliberate:
//   • the offline/isolated loopback fixtures (localPgConfig), and
//   • DATABASE_SSL=disable for a private-network PostgreSQL without server
//     TLS (privateNetworkPgConfig). The URL must agree (sslmode=disable or
//     absent); a contradiction in either direction is refused. The default —
//     unset, empty or legacy values — remains the verified managed policy.
export function runtimePgConfig(databaseUrl, env = process.env) {
  const url = new URL(databaseUrl);
  const ssl = (env.DATABASE_SSL ?? '').trim().toLowerCase();
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localFixture = loopback && (env.NODE_ENV !== 'production' ||
    ['deploy-preview', 'branch-deploy'].includes(env.CONTEXT) ||
    (url.username === 'karixo_build' && url.pathname === '/build_only' && url.searchParams.has('host')));
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('VERIFIED_DATABASE_TLS_REQUIRED');
  if (ssl === 'disable') {
    // Explicit private-network opt-in. The URL must agree; a URL that demands
    // TLS under this gate is a contradiction — refuse it instead of silently
    // picking a policy in either direction. Loopback fixtures keep their
    // stricter local policy.
    const urlSslMode = url.searchParams.get('sslmode');
    if (urlSslMode !== null && urlSslMode !== 'disable') {
      throw new Error('DATABASE_URL must specify sslmode=disable or no sslmode override when DATABASE_SSL=disable');
    }
    if (localFixture) return localPgConfig(databaseUrl);
    return privateNetworkPgConfig(databaseUrl);
  }
  if (ssl === 'verify-full' || url.searchParams.get('sslmode') === 'verify-full') return managedPgConfig(databaseUrl);
  if (localFixture && ['', 'false', '0', 'disable'].includes(ssl)) return localPgConfig(databaseUrl);
  if (!['', 'true', '1', 'require', 'verify-ca'].includes(ssl)) {
    throw new Error('VERIFIED_DATABASE_TLS_REQUIRED');
  }
  return managedPgConfig(databaseUrl);
}

export function databasePoolMax(value) {
  if (value == null || value === '') return 10;
  if (!/^[1-9][0-9]?$/.test(value) || Number(value) > 64) throw new Error('INVALID_DATABASE_POOL_MAX');
  return Number(value);
}
