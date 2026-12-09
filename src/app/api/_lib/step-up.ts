// ─── SERVER-ENFORCED SENSITIVE ACTION STEP-UP GUARD (PHASE 7) ─────────────
// A protected mutation calls this AFTER the normal role/permission guard. It
// reads the `auth_step_ups` table on the server (never a client timestamp,
// never localStorage) and denies the action when the latest verified second
// factor is absent or older than the freshness window.
//
// This is intentionally a separate layer from RBAC: a user can hold the
// permission, but a sensitive write still requires fresh assurance.

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionToken, hashToken } from "./session-manager";
import { freshSessionStepUp } from "@/services/auth/step-up-service";
import type { StepUpMethod } from "@/services/auth/step-up-service";

/**
 * Discriminated result: a failed check ALWAYS carries the response to return,
 * so callers cannot accidentally return `undefined` from a route handler.
 */
export type StepUpGuardResult =
  | { ok: true; method: StepUpMethod; expiresAt: Date }
  | { ok: false; res: NextResponse };

const ACCEPTED_METHODS: StepUpMethod[] = ["webauthn", "totp"];

export async function requireRecentStepUp(
  req: NextRequest,
  userId: string
): Promise<StepUpGuardResult> {
  const token = getSessionToken(req);
  const fresh = token ? await freshSessionStepUp(userId,hashToken(token)) : null;
  if (!fresh || !ACCEPTED_METHODS.includes(fresh.method)) {
    return {
      ok: false,
      res: NextResponse.json(
        {
          error: "STEP_UP_REQUIRED",
          message: "این عملیات حساس است؛ ابتدا با کلید عبور یا کد امنیتی احراز مجدد کنید.",
          data: { required: true },
        },
        { status: 403 }
      ),
    };
  }
  return { ok: true, method: fresh.method, expiresAt: fresh.expiresAt };
}

export function stepUpRequiredResponse(method?: string): NextResponse {
  return NextResponse.json(
    {
      error: "STEP_UP_REQUIRED",
      message: "این عملیات حساس است؛ ابتدا با کلید عبور یا کد امنیتی احراز مجدد کنید.",
      data: { required: true, method: method ?? null },
    },
    { status: 403 }
  );
}
