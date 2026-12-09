import { NextRequest, NextResponse } from "next/server";
import { superAdminConfigured } from "@/core/auth/super-admin-env";

// ─── LEGACY SUPER-ADMIN BOOTSTRAP — DISABLED ───────────────────────────────
// This endpoint used to create the first super admin from a shared secret in
// `SUPER_ADMIN_BOOTSTRAP_SECRET` and hand back a live session cookie. That made
// it a LOGIN PATH THAT BYPASSED THE PASSWORD: anyone holding the secret got a
// super_admin session without a username, a password or a second factor.
//
// Organizational authentication is now username + password
// (see docs/staff-auth.md). The first super admin is defined by the deployment
// environment:
//
//   SUPER_ADMIN_USERNAME        +  SUPER_ADMIN_PASSWORD_HASH (or _PASSWORD)
//
// and is created idempotently on the first request by
// `ensureSuperAdminFromEnv()`. There is therefore no runtime ceremony that can
// mint a privileged identity — so this route is permanently closed.
//
// It stays mounted (instead of being deleted) so an outdated operator script
// gets an explicit, actionable error rather than a 404, and so the closed door
// is visible in the codebase and in tests.

export async function POST(_req: NextRequest) {
  const configured = superAdminConfigured();

  const response = NextResponse.json(
    {
      error: "BOOTSTRAP_DEPRECATED",
      message: configured
        ? "راه‌اندازی اولیه از این مسیر غیرفعال شده است؛ با نام کاربری و رمز عبور تعریف‌شده در متغیرهای محیطی از /super-admin/login وارد شوید"
        : "راه‌اندازی اولیه از این مسیر غیرفعال شده است؛ مدیر ارشد با متغیرهای SUPER_ADMIN_USERNAME و SUPER_ADMIN_PASSWORD_HASH تعریف می‌شود",
      loginPath: "/super-admin/login",
      superAdminConfigured: configured,
    },
    { status: 410 }
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
