import { randomUUID } from "node:crypto";
import { z } from "zod";

const SCOPE = "facility:shahkar:get";
const hosts = { sandbox: "https://sandboxapi.finnotech.ir", production: "https://api.finnotech.ir" } as const;
const tokenResponse = z.object({ status: z.literal("DONE"), result: z.object({
  value: z.string().regex(/^[A-Za-z0-9_.~+/=-]{1,8192}$/), scopes: z.array(z.string()),
}) });
const matchResponse = z.object({ status: z.literal("DONE"), trackId: z.string(), result: z.object({ isValid: z.boolean() }) });

export type ShahkarResult =
  | { kind: "match" | "mismatch"; trackId: string }
  | { kind: "invalid_input" | "not_configured" | "provider_auth" | "rate_limited" | "unavailable" | "invalid_response" };

/** Server-side evidence only. Never approves/rejects a case or substitutes for OTP.
 * No default environment, redirects, automatic replay, or raw provider errors. */
export async function checkShahkar(
  subject: { mobile: string; nationalCode: string },
  config: { environment: string; clientId: string; secret: string; operatorNid: string },
  request: typeof fetch = fetch,
): Promise<ShahkarResult> {
  if (!/^09[0-9]{9}$/.test(subject.mobile) || !/^[0-9]{10}$/.test(subject.nationalCode)) return { kind: "invalid_input" };
  if ((config.environment !== "sandbox" && config.environment !== "production") ||
      !/^[a-zA-Z0-9]{5,64}$/.test(config.clientId) || !config.secret || !/^[0-9]{10}$/.test(config.operatorNid)) {
    return { kind: "not_configured" };
  }
  const host = hosts[config.environment];
  // Native https/fetch errors and upstream bodies may contain the full URL (PII).
  // Do not attach them as causes or forward them to telemetry.
  const options = { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000) } as const;
  const status = (r: Response): ShahkarResult => r.status === 429 ? { kind: "rate_limited" }
    : r.status === 401 || r.status === 403 ? { kind: "provider_auth" } : { kind: "unavailable" };
  const discard = async (r: Response) => { await r.body?.cancel().catch(() => undefined); return status(r); };
  const read = async (r: Response): Promise<unknown> => {
    if (!r.body) return null;
    const reader = r.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((size += value.length) > 32_768) { await reader.cancel(); return null; }
        chunks.push(value);
      }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
    } finally { reader.releaseLock(); }
  };
  try {
    const token = await request(`${host}/dev/v2/oauth2/token`, {
      ...options, method: "POST", headers: { "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString("base64")}` },
      body: JSON.stringify({ grant_type: "client_credentials", nid: config.operatorNid, scopes: SCOPE }),
    });
    if (!token.ok) return discard(token);
    const parsed = tokenResponse.safeParse(await read(token));
    if (!parsed.success) return { kind: "invalid_response" };
    if (!parsed.data.result.scopes.includes(SCOPE)) return { kind: "provider_auth" };
    const trackId = randomUUID();
    const url = new URL(`${host}/facility/v2/clients/${config.clientId}/shahkar/verify`);
    url.search = new URLSearchParams({ mobile: subject.mobile, nationalCode: subject.nationalCode, trackId }).toString();
    const response = await request(url, { ...options, headers: { Authorization: `Bearer ${parsed.data.result.value}` } });
    if (!response.ok) return discard(response);
    const result = matchResponse.safeParse(await read(response));
    if (!result.success || result.data.trackId !== trackId) return { kind: "invalid_response" };
    return { kind: result.data.result.isValid ? "match" : "mismatch", trackId };
  } catch { return { kind: "unavailable" }; }
}
