// ─── KARIXO WEB AUTHN RELYING PARTY RESOLUTION ─────────────────────────────
// In deployments, pin the relying party to operator configuration rather than
// a request URL that can be derived from Host or forwarded headers.

import type { NextRequest } from "next/server";
import { isProductionRuntime } from "@/core/dev/devMode";
import { trustedBrowserOrigin } from "@/core/security/browser-origin";
import { resolveRpConfig, type RpConfig } from "@/services/webauthn/webauthn-service";

export function rpConfigForRequest(req: NextRequest): RpConfig {
  const origin = trustedBrowserOrigin(req.nextUrl.origin);
  if (!origin) throw new Error("WEBAUTHN_ORIGIN_UNCONFIGURED_OR_MISMATCHED");

  const rp = resolveRpConfig(origin);
  const hostname = new URL(origin).hostname;
  if (rp.rpID !== rp.rpID.toLowerCase() || (isProductionRuntime() && !rp.rpID.includes(".")) ||
      !(hostname === rp.rpID || hostname.endsWith(`.${rp.rpID}`))) {
    throw new Error("WEBAUTHN_RP_ID_MISMATCH");
  }
  return rp;
}
