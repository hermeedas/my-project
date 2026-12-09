"use client";

// ─── KARIXO PERMISSION GATE ───────────────────────────────────────────────
// Renders children only when the live RBAC permission set allows it.
// Keeps permission logic out of individual page components.

import type { ReactNode } from "react";
import { useStaffSession } from "@/core/hooks/useStaffSession";

interface PermissionGateProps {
  children: ReactNode;
  /** Any one of these grants access. */
  permissions: string[];
  /** Optional element rendered when access is denied. */
  fallback?: ReactNode;
  /** Render nothing while permissions load (default hides content). */
  showWhileLoading?: boolean;
}

export function PermissionGate({
  children,
  permissions,
  fallback = null,
  showWhileLoading = false,
}: PermissionGateProps) {
  const { canAny, isLoading } = useStaffSession();

  if (isLoading) return showWhileLoading ? <>{children}</> : null;
  if (!canAny(permissions)) return <>{fallback}</>;
  return <>{children}</>;
}
