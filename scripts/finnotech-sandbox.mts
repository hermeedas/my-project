import { checkShahkar } from "../src/services/kiv/finnotech";

// Explicit synthetic probe. Never accepts a production origin or credentials
// from command arguments. Run separately from the web/Sentry runtime.
if (process.env.FINNOTECH_ALLOW_SYNTHETIC_SANDBOX_PROBE !== "YES") {
  console.error("Sandbox probe disabled");
  process.exitCode = 2;
} else {
  const result = await checkShahkar({
    mobile: process.env.FINNOTECH_SANDBOX_TEST_MOBILE ?? "",
    nationalCode: process.env.FINNOTECH_SANDBOX_TEST_NID ?? "",
  }, {
    environment: "sandbox",
    clientId: process.env.FINNOTECH_SANDBOX_CLIENT_ID ?? "",
    secret: process.env.FINNOTECH_SANDBOX_CLIENT_SECRET ?? "",
    operatorNid: process.env.FINNOTECH_SANDBOX_OPERATOR_NID ?? "",
  });
  console.log(JSON.stringify({ component: "shahkar", environment: "sandbox", result: result.kind,
    ...("trackId" in result ? { trackId: result.trackId } : {}) }));
  if (!("trackId" in result)) process.exitCode = 1;
}
