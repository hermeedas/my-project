import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "@/app/api/_lib/slice";
import { logActivity } from "@/app/api/_lib/activity";
import {
  isWebAuthnEligibleRole,
  listWebAuthnCredentials,
  revokeWebAuthnCredential,
  type StoredWebAuthnCredential,
} from "@/services/webauthn/webauthn-service";

// ─── PASSKEY CREDENTIAL MANAGEMENT (Phase 5) ───────────────────────────────
// Lists (metadata only — never public key) and revokes (soft-delete, audit
// preserved) the caller's own passkeys.

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isWebAuthnEligibleRole(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "کلید عبور فقط برای نقش‌های مدیر و مدیر ارشد است" },
      { status: 403 }
    );
  }

  const rows = await listWebAuthnCredentials(auth.callerUser.user.id);
  return NextResponse.json({
    success: true,
    data: {
      credentials: rows.map((c: StoredWebAuthnCredential) => ({
        id: c.id,
        name: c.name,
        deviceType: c.deviceType,
        backedUp: c.backedUp,
        createdAt: c.createdAt.toISOString(),
        lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
        revokedAt: c.revokedAt?.toISOString() ?? null,
      })),
    },
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  if (!isWebAuthnEligibleRole(auth.callerUser.user.role)) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "کلید عبور فقط برای نقش‌های مدیر و مدیر ارشد است" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const credentialId = typeof body.id === "string" ? body.id.trim() : "";
  if (!credentialId) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "شناسه کلید عبور الزامی است" },
      { status: 400 }
    );
  }

  const revoked = await revokeWebAuthnCredential(auth.callerUser.user.id, credentialId);
  if (!revoked) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "کلید عبور یافت نشد" },
      { status: 404 }
    );
  }

  await logActivity({
    userId: auth.callerUser.user.id,
    action: "webauthn_credential_revoked",
    entityType: "auth",
    metadata: { role: auth.callerUser.user.role, credentialId: credentialId.slice(0, 24) },
  });

  return NextResponse.json({ success: true, message: "کلید عبور باطل شد" });
}
