// ─── KARIXO ISOLATED E2E FIXTURES (isolated harness only) ───────────────────
// Browser-mode E2E logins are isolated synthetic fixtures created by
// scripts/tests/prepare-local-browser-fixtures.ts inside the disposable
// isolated Postgres database of the acceptance runner
// (scripts/tests/run-local-acceptance.sh, browser mode).
//
// There is no operational login path behind this helper: no fixed phone
// numbers, no fixed OTPs, no fixed credentials, no seeded dev accounts.
// Each fixture identity is created fresh per run, every session is a random
// 32-byte token stored as a SHA-256 digest in the isolated database, and the
// fixture file itself is mode 0600, outside the repo, and only written by the
// isolated harness. When KARIXO_E2E_ISOLATED is not "1" this module throws —
// it is never usable against a development or deployment database.

import type { APIRequestContext } from "@playwright/test";
import { closeSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Must match playwright.config.ts. WebKit uses the isolated HTTPS fixture.
export const E2E_BASE_URL: string = process.env.E2E_BASE_URL || "http://localhost:3100";

export const E2E_LOOPBACK_TLS =
  process.env.KARIXO_E2E_ISOLATED === "1" &&
  !!process.env.KARIXO_E2E_TLS_DIR &&
  E2E_BASE_URL === "https://localhost:3443";

export type IsolatedFixtureRole = "client" | "specialist" | "admin" | "support";

export interface IsolatedFixtureIdentity {
  id: string;
  phone: string;
  role: string;
  firstName?: string;
  lastName?: string;
}

interface FixtureEntry extends IsolatedFixtureIdentity {
  tokens: string[];
}

function fixtureFilePath(): string {
  const file = process.env.KARIXO_E2E_PUBLIC_SESSIONS_FILE ?? "";
  if (
    process.env.KARIXO_E2E_ISOLATED !== "1" ||
    !/^\/tmp\/karixo-qa\.[A-Za-z0-9]{8}\/public-sessions$/.test(file)
  ) {
    throw new Error(
      "Isolated harness session file is not configured — " +
        "use scripts/tests/run-local-acceptance.sh in browser mode"
    );
  }
  return file;
}

function loadFixture(role: IsolatedFixtureRole): FixtureEntry {
  const doc = JSON.parse(readFileSync(fixtureFilePath(), "utf8")) as Record<string, FixtureEntry>;
  const entry = doc[role];
  if (!entry) throw new Error(`Isolated fixture "${role}" is missing from the harness session file`);
  if (!Array.isArray(entry.tokens) || entry.tokens.length === 0) {
    throw new Error(`Isolated fixture "${role}" has no sessions (harness misconfiguration)`);
  }
  return entry;
}

/** Identity of the synthetic fixture for this role (never a seeded account). */
export function fixtureIdentity(role: IsolatedFixtureRole): IsolatedFixtureIdentity {
  const { id, phone, role: roleValue, firstName, lastName } = loadFixture(role);
  return { id, phone, role: roleValue, firstName, lastName };
}

/** Atomically claim a session across Playwright workers and retries. */
export function claimSessionToken(directory: string, role: IsolatedFixtureRole, tokens: readonly string[]): string {
  if (!(["client", "specialist", "admin", "support"] as string[]).includes(role)) {
    throw new Error("Invalid isolated fixture role");
  }
  for (let index = 0; index < tokens.length; index++) {
    try {
      // The runner owns this private 0700 directory. Exclusive creation is
      // atomic across processes; even a crashed worker never reuses a token.
      const fd = openSync(join(directory, `session-${role}-${index}.claimed`), "wx", 0o600);
      closeSync(fd);
      return tokens[index]!;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error(
    `Isolated fixture "${role}" session pool exhausted (${tokens.length}) — failing fresh contexts instead of reusing a token`
  );
}

function nextToken(role: IsolatedFixtureRole, entry: FixtureEntry): string {
  return claimSessionToken(dirname(fixtureFilePath()), role, entry.tokens);
}

/**
 * Fresh authenticated API context for the synthetic fixture — each call draws
 * a DISTINCT session from the harness fixture pool, so 50-session probes never
 * reuse one cookie. Never use this outside the isolated harness.
 */
export async function loginViaFixtureFresh(
  playwright: {
    request: {
      newContext(options?: {
        baseURL?: string;
        ignoreHTTPSErrors?: boolean;
        storageState?:
          | string
          | {
              cookies: {
                name: string;
                value: string;
                domain: string;
                path: string;
                expires: number;
                httpOnly: boolean;
                secure: boolean;
                sameSite: "Strict" | "Lax" | "None";
              }[];
              origins: { origin: string; localStorage: { name: string; value: string }[] }[];
            };
      }): Promise<APIRequestContext>;
    };
  },
  role: IsolatedFixtureRole
): Promise<APIRequestContext> {
  const entry = loadFixture(role);
  const token = nextToken(role, entry);
  const host = new URL(E2E_BASE_URL).hostname;
  return playwright.request.newContext({
    baseURL: E2E_BASE_URL,
    ignoreHTTPSErrors: E2E_LOOPBACK_TLS,
    storageState: {
      cookies: [
        {
          name: "karixo_session",
          value: token,
          domain: host,
          path: "/",
          expires: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
  });
}

/**
 * Attach a synthetic fixture session straight to the browser page context
 * (the same cookie a real OTP/password login would set) and return the
 * fixture identity for localStorage init — never a seeded account, never a
 * device-specific credential.
 */
export async function loginAsFixturePage(
  page: import("@playwright/test").Page,
  role: IsolatedFixtureRole
): Promise<IsolatedFixtureIdentity> {
  const entry = loadFixture(role);
  const token = nextToken(role, entry);
  const host = new URL(E2E_BASE_URL).hostname;
  await page.context().addCookies([
    {
      name: "karixo_session",
      value: token,
      domain: host,
      path: "/",
      expires: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    },
  ]);
  return { id: entry.id, phone: entry.phone, role: entry.role, firstName: entry.firstName, lastName: entry.lastName };
}

/** Attach the cookies of an authenticated API context to a browser context. */
export async function applyCookiesToBrowser(
  api: APIRequestContext,
  page: import("@playwright/test").Page
): Promise<void> {
  const state = await api.storageState();
  await page.context().addCookies(state.cookies);
}
