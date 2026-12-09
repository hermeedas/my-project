import { defineConfig, devices } from "@playwright/test";

// ─── KARIXO PLAYWRIGHT E2E CONFIG (P4) ─────────────────────────────────────
// Real browser journeys against the BUILT app (`next start`) + the real API +
// a real database. No mocked responses: the point is the real stack.
//
// Runtime requirements (dev + CI):
//   1. `npm run build:e2e` — builds with CONTEXT=deploy-preview +
//      NEXT_PUBLIC_USE_MOCK_API=true (the explicit, fail-closed mock payment
//      gateway used by browser journeys; real production never enables it).
//   2. An isolated database created by scripts/tests/run-local-acceptance.sh
//      (browser mode): synthetic fixtures are prepared per run and never
//      reused outside it.
//   3. `npm run test:e2e` — starts `next start` on port 3100 (or reuses an
//      already-running instance locally).
//
// Specs never log in through a seeded/operational account or any fixed
// phone/OTP/credential: they attach fresh isolated fixtures created by the
// harness (helpers/isolated-auth.ts), which refuses to run outside
// KARIXO_E2E_ISOLATED=1.

// WebKit in particular needs actual HTTPS for Secure cookies and the
// production CSP. Only the disposable runner may enable the fixture CA exemption.
const APP_URL = "http://localhost:3100";
const BASE_URL = process.env.E2E_BASE_URL || APP_URL;
const loopbackTls = process.env.KARIXO_E2E_ISOLATED === "1" && !!process.env.KARIXO_E2E_TLS_DIR && BASE_URL === "https://localhost:3443";
const appServer = {
  command: "npm run start:e2e -- --hostname 127.0.0.1",
  url: loopbackTls ? APP_URL : BASE_URL,
  reuseExistingServer: !process.env.CI && process.env.KARIXO_E2E_ISOLATED !== "1",
  timeout: 120_000,
};
const webServers: Array<typeof appServer & { ignoreHTTPSErrors?: boolean }> = [appServer];
if (loopbackTls) webServers.push({
  command: "node scripts/tests/loopback-https.mjs",
  url: BASE_URL,
  reuseExistingServer: false,
  timeout: 30_000,
  ignoreHTTPSErrors: true,
});
if (process.env.KARIXO_E2E_ISOLATED === "1") webServers.push({
  command: "node scripts/tests/isolated-sms-fixture.mjs",
  url: "http://127.0.0.1:39876/health",
  reuseExistingServer: false,
  timeout: 30_000,
});

export default defineConfig({
  testDir: "./e2e",
  // Specs are independent (each creates its own unique request flow via the
  // seed helpers), so full parallelism is safe across projects and shards.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 4 : 2,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "list",

  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: loopbackTls,
    // Browser context TLS exceptions do not cover service-worker script
    // loading consistently. Standard Chromium and the worker contract test
    // still cover PWA registration/caching; this HTTPS fixture covers the app.
    serviceWorkers: loopbackTls ? "block" : "allow",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Sandbox-only: PLAYWRIGHT_NO_VIDEO skips ffmpeg-dependent video capture
    // when the CDN ffmpeg binary is unavailable. Unset → default behaviour.
    video: process.env.PLAYWRIGHT_NO_VIDEO ? "off" : "retain-on-failure",
  },

  // Cross-browser: chromium is the primary gate; firefox/webkit extend the
  // matrix. CI installs all three via `npx playwright install --with-deps`.
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { launchOptions: {
          executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote"],
        } } : {}),
      },
    },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],

  webServer: webServers,
});
