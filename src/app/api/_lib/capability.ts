// ─── SERVER-SIDE CAPABILITY GATE ─────────────────────────────────────────────
// Phase 2 (§J: "enforcement precedes presentation"). This is the guard that makes
// a UI lock real: every protected specialist action calls it, so a locked module
// is refused by the server even when the client renders it, and a hidden module
// is refused even when the client links to it.
//
// WHY THIS FILE LIVES IN api/_lib AND NOT IN core/specialist/capabilities
//   The audit proposed `capabilities/requireCapability.ts`. The engine itself
//   (registry / resolver / context) does live there, but a guard that returns a
//   `NextResponse` and consumes `CallerUser` belongs to the HTTP layer — putting
//   it in `core` would make `core` import `app`, inverting the dependency the
//   rest of the codebase is careful about. Same behaviour, correct layering.
//
// §I.3.1 — `hidden` is NOT permitted. A capability hidden because it does not
// apply to this specialist's services is refused exactly like a locked one;
// otherwise "hide it in the UI" would silently become "allow it by URL".
//
// §I.3.4 — states are re-resolved on EVERY call and never cached. A specialist
// suspended mid-project must lose `jobs` at the next transition, not at the next
// page load (that staleness was F-13's hole).
//
// The 403 body carries no PII and no document URLs — only the code, the Persian
// reason, the prerequisite checklist and the next action, so a client can render
// the conversion surface straight from a rejection.

import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  isValidCapabilityKey,
  type CapabilityKey,
} from "@/core/specialist/capabilities/registry";
import {
  resolveCapability,
  type CapabilityState,
} from "@/core/specialist/capabilities/resolveCapabilities";
import { buildCapabilityContext } from "@/core/specialist/capabilities/context";
import { getSpecialistContext } from "./specialist";
import type { CallerUser } from "./slice";

export type CapabilityGateResult =
  | { ok: true; specialistId: string; capability: CapabilityState }
  | { ok: false; res: NextResponse };

/** The subset of a capability state safe to return to a client. */
function publicCapability(capability: CapabilityState) {
  return {
    key: capability.key,
    labelFa: capability.labelFa,
    status: capability.status,
    code: capability.code,
    reasonFa: capability.reasonFa,
    href: capability.href,
    prerequisites: capability.prerequisites.map((p) => ({
      key: p.key,
      labelFa: p.labelFa,
      done: p.done,
      detailFa: p.detailFa ?? null,
      href: p.href ?? null,
    })),
    nextAction: capability.nextAction,
    progress: capability.progress,
    decidedByServiceId: capability.decidedByServiceId,
  };
}

/**
 * Gate one capability for the authenticated caller.
 *
 * Returns 401 (no session), 403 (not a specialist / capability not enabled) or
 * 404 (no specialist profile). An unregistered key is a 403, never a pass —
 * fail closed on a typo rather than fail open on an ungated endpoint.
 */
export async function requireCapability(
  callerUser: CallerUser,
  key: CapabilityKey | string
): Promise<CapabilityGateResult> {
  if (!isValidCapabilityKey(key)) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "UNKNOWN_CAPABILITY", message: "قابلیت ناشناخته" },
        { status: 403 }
      ),
    };
  }

  const role = callerUser.user.role;
  if (role !== "specialist") {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "ROLE_MISMATCH", message: "این مسیر مخصوص متخصصین است" },
        { status: 403 }
      ),
    };
  }

  // Resolves (and self-heals) the caller's own specialist profile. The id comes
  // from the SESSION, so a caller cannot gate themselves as someone else.
  const ctx = await getSpecialistContext(callerUser);
  if (!ctx) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
        { status: 404 }
      ),
    };
  }

  const capabilityContext = await buildCapabilityContext(db, ctx.profile.id, role);
  if (!capabilityContext) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
        { status: 404 }
      ),
    };
  }

  const capability = resolveCapability(key, capabilityContext);
  if (capability.status !== "enabled") {
    // 403 for both `locked` and `hidden` (§I.3.1).
    return {
      ok: false,
      res: NextResponse.json(
        {
          error: capability.code,
          message: capability.reasonFa,
          capability: publicCapability(capability),
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, specialistId: ctx.profile.id, capability };
}

export { publicCapability };
