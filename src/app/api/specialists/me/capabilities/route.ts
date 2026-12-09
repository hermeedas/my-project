import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { requireCallerUser } from "../../../_lib/slice";
import { getSpecialistContext } from "../../../_lib/specialist";
import { publicCapability } from "../../../_lib/capability";
import { CAPABILITY_REGISTRY } from "@/core/specialist/capabilities/registry";
import { resolveCapabilities } from "@/core/specialist/capabilities/resolveCapabilities";
import { buildCapabilityContext } from "@/core/specialist/capabilities/context";
import { getFeatureFlags } from "@/core/config/feature-flags-db";

// ─── GET /api/specialists/me/capabilities ────────────────────────────────────
// Phase 2 (§J). The single read surface the central dashboard renders from:
// every registered capability with its status, lock code, structured
// prerequisite checklist and next action.
//
// This endpoint DESCRIBES state; it never grants it. Each protected action is
// gated independently by `requireCapability` at action time (§I.3.4), so a
// client that ignores this payload — or edits it — gains nothing.
//
// Discipline borrowed from /me/qualifications: NO PII and NO document URLs.
// Prerequisites carry labels, done-flags and hrefs only, so this response is
// safe to cache in a client store and safe to log.

/** Flags surfaced so the dashboard can decide how to PRESENT capabilities. */
const PRESENTATION_FLAGS = ["feature.capability_engine", "feature.central_dashboard"];

export async function GET(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  // Role is checked BEFORE the profile lookup so this endpoint answers a
  // non-specialist exactly the way `requireCapability` does (403 ROLE_MISMATCH).
  // Going straight to getSpecialistContext instead returned 404 for a client,
  // which made the read surface and the guard disagree about the same fact —
  // and a 404 here also leaks whether an account has a specialist profile.
  if (auth.callerUser.user.role !== "specialist") {
    return NextResponse.json(
      {
        error: "ROLE_MISMATCH",
        message: "این مسیر مخصوص متخصصین است",
        // The resolver's step-1 answer, spelled out: every capability is hidden
        // for a non-specialist. Consistent with §I.3.1 — hidden never permitted.
        capabilities: CAPABILITY_REGISTRY.map((definition) => ({
          key: definition.key,
          status: "hidden" as const,
          code: "ROLE_MISMATCH" as const,
        })),
      },
      { status: 403 }
    );
  }

  const ctx = await getSpecialistContext(auth.callerUser);
  if (!ctx) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const capabilityContext = await buildCapabilityContext(
    db,
    ctx.profile.id,
    auth.callerUser.user.role
  );
  if (!capabilityContext) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "پروفایل متخصص برای این حساب یافت نشد" },
      { status: 404 }
    );
  }

  const resolved = resolveCapabilities(capabilityContext);
  const presentation = await getFeatureFlags(PRESENTATION_FLAGS, {
    userId: auth.callerUser.user.id,
    role: auth.callerUser.user.role,
  });

  const enabled = resolved.filter((c) => c.status === "enabled").length;
  const locked = resolved.filter((c) => c.status === "locked").length;
  const hidden = resolved.filter((c) => c.status === "hidden").length;

  return NextResponse.json({
    success: true,
    data: {
      capabilities: resolved.map(publicCapability),
      // The single next thing to do, across every locked capability: the
      // conversion surface needs one answer, not a list of eleven.
      nextAction:
        resolved
          .filter((c) => c.status === "locked" && c.nextAction)
          .sort((a, b) => b.progress.percent - a.progress.percent)
          .map((c) => ({
            capabilityKey: c.key,
            capabilityLabelFa: c.labelFa,
            code: c.code,
            reasonFa: c.reasonFa,
            // Spread first would clobber these; the action's own label is what
            // the button says, the capability label is what it unlocks.
            actionLabelFa: c.nextAction!.labelFa,
            href: c.nextAction!.href,
          }))[0] ?? null,
      summary: {
        total: resolved.length,
        registered: CAPABILITY_REGISTRY.length,
        enabled,
        locked,
        hidden,
      },
      // Read-only echo of the ladder so the UI can explain a TIER_REQUIRED lock
      // without a second round-trip. Derived server-side; a client cannot write it.
      standing: {
        identityApproved: capabilityContext.identityApproved,
        permissionLevel: capabilityContext.permissionLevel,
        trustScore: Math.round(capabilityContext.trustScore),
        profileCompletion: Math.round(capabilityContext.profileCompletion),
        claimedServices: capabilityContext.claimedServiceIds.length,
        approvedBankCards: capabilityContext.approvedBankCards,
      },
      presentation,
    },
  });
}
