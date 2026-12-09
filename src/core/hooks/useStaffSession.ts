"use client";

// ─── KARIXO STAFF SESSION HOOK ────────────────────────────────────────────
// Resolves the current staff member's role AND their live permission set,
// loaded from the RBAC database (never hardcoded in components).
//
// The unauthenticated state is DERIVED during render (no effect sync), and
// permissions are only exposed once they have been loaded for the current
// user id — a role switch can never transiently expose another role's
// permissions.

import { useEffect, useState } from "react";
import { useCurrentUser } from "./useCurrentUser";
import type { Role } from "@/core/auth/rbac";

interface RoleRecord {
  id: string;
  key: string;
  name: string;
  permissionKeys: string[];
}

export interface StaffSession {
  role: Role | null;
  roleName: string;
  permissions: string[];
  isAuthenticated: boolean;
  isLoading: boolean;
  /** Checks a single permission key against the live RBAC set. */
  can: (permissionKey: string) => boolean;
  /** True when at least one of the keys is granted. */
  canAny: (permissionKeys: string[]) => boolean;
}

export function useStaffSession(): StaffSession {
  const { user, isAuthenticated, isLoading: sessionLoading } = useCurrentUser();
  const [permissions, setPermissions] = useState<string[]>([]);
  const [roleName, setRoleName] = useState("");
  // The user id the fetched permissions belong to. Until a fetch completes
  // for the CURRENT user, no permissions are exposed.
  const [loadedForUserId, setLoadedForUserId] = useState<string | null>(null);

  useEffect(() => {
    if (sessionLoading || !isAuthenticated || !user) return;

    let active = true;
    fetch("/api/admin/roles")
      .then((r) => r.json())
      .then((d) => {
        if (!active || !d?.success) return;
        const match = (d.data as RoleRecord[]).find((r) => r.key === user.role);
        setPermissions(match?.permissionKeys ?? []);
        setRoleName(match?.name ?? "");
        setLoadedForUserId(user.id);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [sessionLoading, isAuthenticated, user]);

  // Permissions are only trustworthy once loaded for the current user.
  const permissionsReady = !!user && loadedForUserId === user.id;
  const effectivePermissions = permissionsReady ? permissions : [];
  const effectiveRoleName = permissionsReady ? roleName : "";

  const can = (key: string) => effectivePermissions.includes(key);
  const canAny = (keys: string[]) => keys.some((k) => effectivePermissions.includes(k));

  return {
    role: user?.role ?? null,
    roleName: effectiveRoleName,
    permissions: effectivePermissions,
    isAuthenticated,
    isLoading: sessionLoading || (isAuthenticated && !permissionsReady),
    can,
    canAny,
  };
}
