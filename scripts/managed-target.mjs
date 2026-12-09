// Independent operator-supplied ID. It is not a credential and must not come
// from DATABASE_URL or be copied with app data into a different environment.
// Managed Web and Worker processes must prove their independently enrolled
// target. Missing or mismatched operator configuration fails closed.
export function managedTargetProof(env, config) {
  const id = parseManagedTargetId(env.KARIXO_MANAGED_TARGET_ID);
  if (!config || !id || !matchesManagedEndpoint(config, env.KARIXO_MANAGED_TARGET_ENDPOINT)) {
    throw new Error("MANAGED_TARGET_CONFIG_REQUIRED");
  }
  return managedTargetQuery(id, config.database, config.user);
}

export function parseManagedTargetId(value) {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
    ? value.toLowerCase()
    : null;
}

// Independent host:port pin protects against pointing the DSN at a physical
// clone (where both the enrolled row and the database OID can be preserved).
export function matchesManagedEndpoint(config, expectedEndpoint) {
  const host = config.host.toLowerCase();
  const endpoint = host.includes(":") ? `[${host}]:${config.port}` : `${host}:${config.port}`;
  return typeof expectedEndpoint === "string" && expectedEndpoint.toLowerCase() === endpoint;
}

// Use the same fixed SQL on the connection/transaction which will write.
// Never read back or print a mismatch's marker, role, or database name.
export function managedTargetQuery(id, database, role) {
  return {
    text: `SELECT NOT pg_catalog.pg_is_in_recovery()
      AND pg_catalog.current_database() = $2
      AND CURRENT_USER = $3
      AND EXISTS (
        SELECT 1 FROM karixo_ops.managed_target AS target
        JOIN pg_catalog.pg_database AS db ON db.oid = target.database_oid
        WHERE target.singleton AND target.target_id = $1::uuid
          AND db.datname = pg_catalog.current_database()
      ) AS matched`,
    values: [id, database, role],
  };
}
