// ─── KARIXO AUDIT SERVICE (SERVER) ────────────────────────────────────────
// Single entry point for writing staff activity into admin_activity_logs.
// Every privileged mutation in the admin area must call recordAudit().

import { db } from "@/db";
import { adminActivityLogs } from "@/db/schema";
import { parseUserAgent, extractIp } from "@/core/utils/userAgent";

export type AuditModule =
  | "users"
  | "specialists"
  | "finance"
  | "requests"
  | "support"
  | "system"
  | "staff"
  | "roles"
  | "security";

export interface AuditInput {
  /** Human readable actor name, e.g. "مدیر ارشد". */
  userName: string;
  /** Actor role label, e.g. "مدیر مالی". */
  roleName: string;
  /** What happened, in Persian. */
  action: string;
  module: AuditModule;
  result?: "success" | "failure";
  systemUserId?: string | null;
  details?: Record<string, unknown>;
  /** Request headers, used to capture IP / browser / OS. */
  headers?: Headers;
}

/**
 * Persists an audit entry. Never throws — auditing must not break business flows.
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    const ua = parseUserAgent(input.headers?.get("user-agent"));

    await db.insert(adminActivityLogs).values({
      systemUserId: input.systemUserId ?? null,
      userName: input.userName,
      roleName: input.roleName,
      action: input.action,
      module: input.module,
      result: input.result ?? "success",
      ipAddress: input.headers ? extractIp(input.headers) : null,
      userAgent: ua.raw || null,
      browser: ua.browser,
      os: ua.os,
      details: input.details ?? {},
    });
  } catch {
    // Intentionally swallowed: audit failures must stay non-blocking.
  }
}

/** Convenience helper for reading actor identity from request headers. */
export function resolveActor(headers: Headers): { userName: string; roleName: string } {
  return {
    userName: headers.get("x-karixo-actor-name") || "مدیر سیستم",
    roleName: headers.get("x-karixo-actor-role") || "مدیر ارشد",
  };
}
