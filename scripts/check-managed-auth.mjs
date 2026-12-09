import { isIP } from "node:net";
import { fileURLToPath } from "node:url";

function httpsOrigin(value, allowTrailingSlash = false) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || (value !== url.origin && (!allowTrailingSlash || value !== `${url.origin}/`))) return null;
    if (!url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".")) return null;
    return url;
  } catch {
    return null;
  }
}

// Configuration gate only. Do not derive/report a key, hash or fingerprint.
// A valid configuration cannot establish continuity with existing credentials.
export function checkManagedAuth(env) {
  const issues = [];
  if (env.NODE_ENV !== "production") issues.push("PRODUCTION_RUNTIME_REQUIRED");
  if ((env.AUTH_PASSWORD_PEPPER?.trim().length ?? 0) < 16) issues.push("STAFF_PEPPER_UNCONFIGURED");
  if ((env.OTP_HMAC_SECRET?.trim().length ?? 0) < 32) issues.push("OTP_USES_FALLBACK");
  // A process-local limiter cannot bound attempts across instances, so it is
  // not an acceptable production backend.
  if ((env.RATE_LIMIT_BACKEND?.trim().toLowerCase() ?? "") === "memory") {
    issues.push("MEMORY_RATE_LIMIT_IN_PRODUCTION");
  }
  const site = httpsOrigin(env.NEXT_PUBLIC_SITE_URL?.trim(), true);
  const origin = httpsOrigin(env.WEB_AUTHN_ORIGIN?.trim());
  if (!site || !origin || site.origin !== origin.origin) issues.push("WEBAUTHN_ORIGIN_MISMATCH");
  const rp = env.WEB_AUTHN_RP_ID?.trim();
  if (!origin || !rp || rp !== rp.toLowerCase() || !rp.includes(".") ||
      !(origin.hostname === rp || origin.hostname.endsWith(`.${rp}`))) issues.push("WEBAUTHN_RP_ID_MISMATCH");
  const testFlags = ["ALLOW_TEST_AUTH", "ALLOW_TEST_SEED", "E2E_ALLOW_TEST_AUTH", "NEXT_PUBLIC_USE_MOCK_API",
    "KARIXO_E2E_ISOLATED", "OTP_PROVIDER"];
  if (testFlags.some((key) => {
    if (key === "OTP_PROVIDER") return (env[key]?.trim().toLowerCase() ?? "") === "mock";
    return !["", "false", "0", "no", "off"].includes(env[key]?.trim().toLowerCase() ?? "");
  })) {
    issues.push("TEST_AUTH_OR_MOCK_FLAG_ENABLED");
  }
  return { status: issues.length ? "blocked" : "configuration_ok", issues, credentialContinuity: "not_verified" };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.length !== 2) {
    console.error("[auth-check] use the private runtime environment; positional arguments are not accepted");
    process.exitCode = 2;
  } else {
    const result = checkManagedAuth(process.env);
    console.log(JSON.stringify(result));
    if (result.status === "blocked") process.exitCode = 1;
  }
}
