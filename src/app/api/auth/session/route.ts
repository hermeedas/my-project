import { NextRequest, NextResponse } from "next/server";
import { validateSessionAccount, getSessionToken } from "../../_lib/session-manager";

// ─── KARIXO SESSION API (M14 hardening) ────────────────────────────────────
// The session user payload is built from the `users` table — the single
// source of truth. No dependency on the dev TEST_ACCOUNTS registry: profile
// edits (name, email, avatar) survive logout/login because this endpoint
// reads the persisted row.

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const token = getSessionToken(req);
  if (!token) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "لطفا وارد شوید" },
      { status: 401, headers: PRIVATE }
    );
  }

  // The session must resolve against the sessions table (hashed lookup) —
  // a forged karixo_token_* header no longer works.
  const user = await validateSessionAccount(token);
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "نشست معتبر نیست" }, { status: 401, headers: PRIVATE });
  }

  return NextResponse.json({
    success: true,
    data: {
      user: {
        id: user.id,
        phone: user.phone,
        email: user.email ?? null,
        firstName: user.firstName ?? "",
        lastName: user.lastName ?? "",
        avatarUrl: user.avatarUrl ?? null,
        role: user.role,
        isActive: user.isActive,
        isVerified: user.isVerified,
      },
    },
  }, { headers: PRIVATE });
}
