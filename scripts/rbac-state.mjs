export async function inspectRbac(client, matrix) {
  const keys = Object.keys(matrix);
  const permKeys = [...new Set(Object.values(matrix).flat())];
  const roles = (await client.query(`SELECT id,key,is_system,is_active FROM public.roles WHERE key=ANY($1::text[])`, [keys])).rows;
  const permissions = (await client.query(`SELECT id,key FROM public.permissions WHERE key=ANY($1::text[])`, [permKeys])).rows;
  const byRole = new Map(roles.map((r) => [r.key, r]));
  const byPermission = new Map(permissions.map((p) => [p.key, p]));
  const actual = (await client.query(`SELECT r.key AS role,p.key AS permission FROM public.role_permissions l
    JOIN public.roles r ON r.id=l.role_id JOIN public.permissions p ON p.id=l.permission_id WHERE r.key=ANY($1::text[])`, [keys])).rows;
  const links = new Set(actual.map(({ role, permission }) => `${role}\0${permission}`));
  const managedKeys = new Set(permKeys);
  return {
    missingRoles: keys.filter((k) => !byRole.has(k)),
    missingPermissions: permKeys.filter((k) => !byPermission.has(k)),
    missingLinks: keys.flatMap((role) => matrix[role].filter((permission) => !links.has(`${role}\0${permission}`)).map((permission) => ({ role, permission }))),
    conflicts: roles.filter((r) => !r.is_system || !r.is_active).map((r) => r.key),
    unexpectedMatrixLinks: actual.filter(({ role, permission }) => managedKeys.has(permission) && !matrix[role].includes(permission)),
    preservedOtherLinks: actual.filter(({permission}) => !managedKeys.has(permission)).length,
  };
}

export const hasRbacConflicts = (p) => p.conflicts.length > 0 || p.unexpectedMatrixLinks.length > 0;
export const countRbacChanges = (p) => p.missingRoles.length + p.missingPermissions.length + p.missingLinks.length;
