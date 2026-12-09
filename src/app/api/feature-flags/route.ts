import { NextRequest, NextResponse } from "next/server";
import { requireStaffAccess } from "../_lib/authorization";
import { requireRecentStepUp } from "../_lib/step-up";
import {
  listFeatureFlags,
  setFeatureFlag,
} from "@/core/config/feature-flags-db";
import { isValidFeatureFlagKey } from "@/core/config/feature-flags";

// H-10 — this route used to serve a hardcoded constant and mutate it in
// process memory, so an operator's toggle vanished on the next deploy (or on
// any other instance) while the `feature_flags` table it was seeded into went
// unread. It is now DB-backed: GET reads the table merged over the code
// registry defaults, PATCH upserts.
//
// Response shape is unchanged (`{ success, data }` / `{ success, message, data }`)
// so src/app/admin/features/page.tsx keeps working; `data` items gained
// `targetRoles` and `overridden` but keep every field it already read.

// FORENSIC FIX (audit round 3): the previous GET was unauthenticated, so any
// signed-in user could read every flag (and any history of overrides). The
// endpoint is now staff-gated; a public /api/feature-flags is not part of
// the documented surface.
export async function GET(req: NextRequest) {
  const auth = await requireStaffAccess(req, "system.features.manage");
  if (!auth.ok) return auth.res;
  try {
    const data = await listFeatureFlags();
    return NextResponse.json({ success: true, data });
  } catch {
    return NextResponse.json(
      { error: "FLAG_ERROR", message: "خطا در دریافت قابلیت‌ها" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireStaffAccess(req, "system.features.manage");
  if (!auth.ok) return auth.res;
  const stepUp = await requireRecentStepUp(req, auth.ctx.user.id);
  if (!stepUp.ok) return stepUp.res;
  try {
    const body = await req.json().catch(() => ({}));
    const { key, enabled, rolloutPercent, targetRoles, description } = body;

    // Only registered keys may be written: without this an operator (or anyone
    // who can reach this endpoint) could invent a flag key that no code reads,
    // or typo one and silently "disable" nothing.
    if (!isValidFeatureFlagKey(key)) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "قابلیت مورد نظر یافت نشد" },
        { status: 404 }
      );
    }

    if (enabled !== undefined && typeof enabled !== "boolean") {
      return NextResponse.json(
        { error: "VALIDATION", message: "مقدار enabled باید boolean باشد" },
        { status: 400 }
      );
    }
    if (
      rolloutPercent !== undefined &&
      (typeof rolloutPercent !== "number" || !Number.isFinite(rolloutPercent))
    ) {
      return NextResponse.json(
        { error: "VALIDATION", message: "مقدار rolloutPercent باید عدد باشد" },
        { status: 400 }
      );
    }

    const flag = await setFeatureFlag(
      key,
      { enabled, rolloutPercent, targetRoles, description },
      auth.ctx.user.id ?? null
    );
    if (!flag) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "قابلیت مورد نظر یافت نشد" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `وضعیت «${flag.description}» به‌روزرسانی شد`,
      data: flag,
    });
  } catch {
    return NextResponse.json(
      { error: "FLAG_ERROR", message: "خطا در به‌روزرسانی قابلیت" },
      { status: 500 }
    );
  }
}
