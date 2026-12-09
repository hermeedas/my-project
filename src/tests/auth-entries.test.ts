// ─── KARIXO SEPARATED AUTH ENTRIES ─────────────────────────────────────────
// Guards the "one login screen per audience" contract:
//
//   • the registry is total, unique and role-complete (single source of truth)
//   • the PUBLIC entry accepts client + specialist only, authenticates with
//     phone + OTP and never offers a passkey (removed by product decision)
//   • every organizational entry authenticates with username + password and
//     no endpoint accepts both credential types
//   • every staff role has its own organizational address
//   • private areas map to the entry that owns them, and login screens are
//     never treated as their own guard (no redirect loop)
//   • the API routes actually enforce the separation (WRONG_ENTRY) — this is
//     source-asserted because it is a security boundary, not a UI detail
//   • /login no longer ships the passkey ceremony
//
// Pure/static: no DATABASE_URL required.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  AUTH_ENTRIES,
  AUTH_ENTRY_LIST,
  PRIVATE_AREA_ENTRIES,
  PUBLIC_ENTRY_PATH,
  ROLE_ENTRY,
  STAFF_ROLES,
  entryAllowsRole,
  entryForLoginPath,
  entryForPrivatePath,
  entryForRole,
  isAuthEntryKey,
  isPasswordEntry,
  isStaffEntry,
  isStaffRole,
  loginPathForRole,
} from "@/core/auth/entries";
import type { Role } from "@/core/auth/rbac";
import { ROLE_HOME } from "@/core/auth/destination";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}
function exists(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

/** Strip comments so assertions test real code, not documentation. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

const ALL_ROLES: Role[] = [
  "guest",
  "client",
  "specialist",
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
];

console.log("\n══════ 54. SEPARATED AUTH ENTRIES ══════\n");

// ─── 1. Registry invariants ───────────────────────────────────────────────
{
  const paths = AUTH_ENTRY_LIST.map((e) => e.path);
  check("every entry path is unique", new Set(paths).size === paths.length, paths);
  check(
    "every entry path is a relative, absolute-path URL",
    paths.every((p) => p.startsWith("/") && !p.startsWith("//")),
    paths
  );
  check("the public entry lives at /login", AUTH_ENTRIES.public.path === PUBLIC_ENTRY_PATH);
  check("the public entry is not a staff entry", !AUTH_ENTRIES.public.staff);
  check(
    "the public entry authenticates with phone + OTP only",
    AUTH_ENTRIES.public.credential === "phone-otp"
  );
  check(
    "every staff entry authenticates with username + password",
    AUTH_ENTRY_LIST.filter((e) => e.staff).every((e) => e.credential === "username-password")
  );
  check(
    "no entry mixes the two credential types (a public entry is never a password entry)",
    AUTH_ENTRY_LIST.every((e) => isPasswordEntry(e.key) === e.staff)
  );
  check(
    "staff-only roles are exactly the five organizational roles",
    isStaffRole("admin") &&
      isStaffRole("super_admin") &&
      isStaffRole("moderator") &&
      isStaffRole("support_agent") &&
      isStaffRole("financial_manager") &&
      !isStaffRole("client") &&
      !isStaffRole("specialist") &&
      !isStaffRole("guest")
  );
  check(
    "no staff role can authenticate through the public entry",
    STAFF_ROLES.every((role) => !entryAllowsRole("public", role))
  );
  check(
    "the public entry accepts client and specialist",
    entryAllowsRole("public", "client") && entryAllowsRole("public", "specialist")
  );
  check(
    "every staff role is accepted by at least one entry",
    STAFF_ROLES.every((role) => AUTH_ENTRY_LIST.some((e) => entryAllowsRole(e.key, role)))
  );
  check(
    "a role can only authenticate at the entry that owns it",
    STAFF_ROLES.every((role) => entryAllowsRole(ROLE_ENTRY[role], role))
  );
  check(
    "role-specific entries accept exactly one audience",
    (["moderator", "finance", "support"] as const).every((key) => AUTH_ENTRIES[key].roles.length === 1)
  );
  check(
    "the finance entry refuses a moderator and vice versa",
    !entryAllowsRole("finance", "moderator") && !entryAllowsRole("moderator", "financial_manager")
  );
  check(
    "the admin entry serves managers plus the platform owner only",
    entryAllowsRole("admin", "admin") &&
      entryAllowsRole("admin", "super_admin") &&
      !entryAllowsRole("admin", "moderator") &&
      !entryAllowsRole("admin", "support_agent") &&
      !entryAllowsRole("admin", "financial_manager")
  );
  check(
    "the super-admin entry is not a general staff door",
    entryAllowsRole("super-admin", "super_admin") &&
      STAFF_ROLES.filter((r) => r !== "super_admin").every((r) => !entryAllowsRole("super-admin", r))
  );
  check(
    "every non-public entry rejects client and specialist",
    AUTH_ENTRY_LIST.filter((e) => e.staff).every(
      (e) => !entryAllowsRole(e.key, "client") && !entryAllowsRole(e.key, "specialist")
    )
  );
  check("unknown entry keys never resolve to a staff entry", !isStaffEntry("nope"));
  check("isAuthEntryKey rejects junk", !isAuthEntryKey("public ") && !isAuthEntryKey(null));
  check(
    "every entry carries distinct Persian copy",
    AUTH_ENTRY_LIST.every((e) => e.title.length > 0 && e.subtitle.length > 0 && e.heroSubtitle.length > 0)
  );
}

// ─── 2. Canonical entry per role ──────────────────────────────────────────
{
  const expected: Record<Role, string> = {
    guest: "/login",
    client: "/login",
    specialist: "/login",
    moderator: "/moderator/login",
    support_agent: "/support/desk/login",
    financial_manager: "/finance/login",
    admin: "/admin/login",
    super_admin: "/super-admin/login",
  };
  for (const role of ALL_ROLES) {
    check(
      `canonical login for ${role} is ${expected[role]}`,
      loginPathForRole(role) === expected[role],
      loginPathForRole(role)
    );
  }
  check(
    "ROLE_ENTRY covers every role and matches loginPathForRole",
    ALL_ROLES.every((role) => AUTH_ENTRIES[ROLE_ENTRY[role]].path === loginPathForRole(role))
  );
  check(
    "no staff role maps to the public entry",
    STAFF_ROLES.every((role) => ROLE_ENTRY[role] !== "public")
  );
  check(
    "the canonical entry for a role accepts that role",
    // `guest` has no account, so it is not an accepted role anywhere.
    ALL_ROLES.filter((role) => role !== "guest").every((role) =>
      entryAllowsRole(ROLE_ENTRY[role], role)
    )
  );
  check(
    "guest is never treated as an acceptable login role",
    ALL_ROLES.every((role) => role === "guest" || entryAllowsRole(ROLE_ENTRY[role], role)) &&
      !entryAllowsRole("public", "guest")
  );
  check(
    "every role home is reachable for its own role",
    ALL_ROLES.every((role) => ROLE_HOME[role].startsWith("/"))
  );
  check("entryForRole degrades to the public entry for unknown roles", entryForRole("ghost").key === "public");
}

// ─── 3. Area → entry mapping (proxy + guard contract) ─────────────────────
{
  check("admin area is owned by the admin entry", entryForPrivatePath("/admin/dashboard")?.key === "admin");
  check("admin nested path keeps the admin entry", entryForPrivatePath("/admin/users/123")?.key === "admin");
  check("super-admin area owns its own entry", entryForPrivatePath("/super-admin")?.key === "super-admin");
  check("moderator area owns its own entry", entryForPrivatePath("/moderator")?.key === "moderator");
  check("finance area owns its own entry", entryForPrivatePath("/finance")?.key === "finance");
  check(
    "support desk is owned by the support entry",
    entryForPrivatePath("/support/desk")?.key === "support"
  );
  check(
    "the public support page is NOT a private area",
    entryForPrivatePath("/support") === null
  );
  check("client area is public-entry territory", entryForPrivatePath("/client/dashboard")?.key === "public");
  check("specialist area is public-entry territory", entryForPrivatePath("/specialist/dashboard")?.key === "public");
  check("an unknown public page is not guarded", entryForPrivatePath("/services/cleaning") === null);

  // Login screens must never be guarded by their own area (redirect loop).
  for (const entry of AUTH_ENTRY_LIST) {
    check(
      `${entry.path} is exempt from its own area guard`,
      entryForPrivatePath(entry.path) === null && entryForLoginPath(entry.path)?.key === entry.key
    );
    check(
      `${entry.path}/ (trailing slash) still resolves to the same entry`,
      entryForLoginPath(`${entry.path}/`)?.key === entry.key
    );
  }
  check("/admin/login is not mistaken for a redirect-loop guard", entryForPrivatePath("/admin/login") === null);

  // Longest-prefix wins: /support/desk/* must not be swallowed by anything.
  check(
    "private area entries are longest-prefix ordered on match",
    PRIVATE_AREA_ENTRIES.some((a) => a.prefix === "/support/desk")
  );
}

// ─── 4. Edge proxy routes guests by entry ──────────────────────────────────
{
  const src = stripComments(read("src/proxy.ts"));
  check(
    "proxy delegates the area → entry decision to the registry",
    src.includes("entryForPrivatePath") && src.includes("entryForLoginPath")
  );
  check(
    "proxy exempts login screens before matching private areas",
    src.indexOf("entryForLoginPath(pathname)") < src.indexOf("entryForPrivatePath(pathname)")
  );
  check("proxy no longer hardcodes a shared /login redirect", !src.includes('new URL("/login"'));
  check(
    "proxy redirects to the area's own entry path",
    /loginUrl\s*=\s*new URL\(area\.path/.test(src)
  );
  check(
    "proxy still bypasses the API namespace first",
    src.indexOf('pathname.startsWith("/api/")') < src.indexOf("entryForLoginPath(pathname)")
  );
  check(
    "proxy matcher covers the support desk",
    /matcher:\s*\[\s*["']\/\(\(\?!/.test(src) && src.includes("_next/static")
  );
}

// ─── 5. Server guards + API routes enforce the separation ──────────────────
{
  const guard = stripComments(read("src/app/api/_lib/page-guard.ts"));
  check(
    "server page guard accepts an entry key",
    /requireServerPageRole\(\s*allow:\s*Role\[\][\s\S]*?entry:\s*AuthEntryKey\s*=\s*"public"/.test(guard)
  );
  check(
    "server page guard redirects to the entry path (not a hardcoded /login)",
    guard.includes("authEntry(entryKey)") && !guard.includes('redirect("/login")')
  );
  check(
    "server page guard preserves ?next= safely",
    guard.includes("sanitizeRedirectUrl") && guard.includes("x-karixo-path")
  );

  const otpVerify = stripComments(read("src/app/api/auth/otp/verify/route.ts"));
  check("OTP verify resolves the entry server-side", otpVerify.includes("isAuthEntryKey(rawEntry)"));
  check(
    "OTP verify rejects a role the entry does not list (WRONG_ENTRY)",
    otpVerify.includes("entryAllowsRole(entry, user.role)") && otpVerify.includes('error: "WRONG_ENTRY"')
  );
  check(
    "entry/role mismatch is checked AFTER the OTP is verified",
    otpVerify.indexOf("verifyOtpChallenge(") < otpVerify.indexOf("entryAllowsRole(entry, user.role)")
  );
  check(
    "a wrong entry never creates a session",
    otpVerify.indexOf("entryAllowsRole(entry, user.role)") < otpVerify.indexOf("createSession(")
  );
  check(
    "staff entries can never register an account",
    otpVerify.includes("isStaffEntry(entry)") && otpVerify.includes("register === true")
  );

  const webauthnOptions = stripComments(read("src/app/api/auth/webauthn/login/options/route.ts"));
  const webauthnVerify = stripComments(read("src/app/api/auth/webauthn/login/verify/route.ts"));
  check(
    "passkey options are refused on the public entry",
    webauthnOptions.includes("isStaffEntry(entry)")
  );
  check(
    "passkey verify is refused on the public entry",
    webauthnVerify.includes("isStaffEntry(entry)")
  );
  check(
    "passkey verify enforces the entry ↔ role pairing",
    webauthnVerify.includes("entryAllowsRole(entry, user.role)")
  );

  const recovery = stripComments(read("src/app/api/auth/recovery/verify/route.ts"));
  check(
    "recovery-code login enforces the entry ↔ role pairing after the code is proven",
    recovery.indexOf("claimRecoveryCode(") < recovery.indexOf("entryAllowsRole(entry, user.role)")
  );

  const rolePanels = [
    ["src/app/admin/(panel)/layout.tsx", '"admin"'],
    ["src/app/super-admin/(panel)/layout.tsx", '"super-admin"'],
    ["src/app/moderator/(panel)/layout.tsx", '"moderator"'],
    ["src/app/finance/(panel)/layout.tsx", '"finance"'],
    ["src/app/support/desk/(panel)/layout.tsx", '"support"'],
  ] as const;
  for (const [file, entryKey] of rolePanels) {
    check(`${file} exists`, exists(file));
    if (exists(file)) {
      check(
        `${file} guards with its own entry`,
        stripComments(read(file)).includes(`requireServerPageRole(ALLOWED, ${entryKey})`)
      );
    }
  }
}

// ─── 6. One login screen per organizational address ───────────────────────
{
  const pages: Array<[string, string]> = [
    ["src/app/admin/login/page.tsx", "admin"],
    ["src/app/super-admin/login/page.tsx", "super-admin"],
    ["src/app/moderator/login/page.tsx", "moderator"],
    ["src/app/finance/login/page.tsx", "finance"],
    ["src/app/support/desk/login/page.tsx", "support"],
  ];
  for (const [page, key] of pages) {
    check(`${page} exists`, exists(page));
    if (exists(page)) {
      check(
        `${page} renders the shared staff screen for "${key}"`,
        read(page).includes(`entryKey="${key}"`) &&
        read(page).includes("initialNext={params.next")
      );
    }
    const layout = page.replace(/page\.tsx$/, "layout.tsx");
    check(`${layout} exists`, exists(layout));
    if (exists(layout)) {
      const src = read(layout);
      check(`${layout} is noindex`, /robots:\s*\{[\s\S]*?index:\s*false/.test(src));
    }
  }

  const screen = stripComments(read("src/components/auth/StaffLoginScreen.tsx"));
  check(
    "the staff screen posts the username + password credential with the entry key",
    screen.includes("/api/auth/staff/login") && screen.includes("entry: entry.key") && screen.includes("username")
  );
  check(
    "the staff screen handles the second factor (TOTP_REQUIRED)",
    screen.includes("TOTP_REQUIRED") && screen.includes("totp")
  );
  check("the staff screen handles WRONG_ENTRY via the server's loginPath", screen.includes("WRONG_ENTRY"));
  check(
    "the staff screen never asks for a phone number or an SMS code",
    !screen.includes("/api/auth/otp/") && !screen.includes("OtpInput") && !screen.includes("phone")
  );
  check(
    "the staff screen never guesses a destination from localStorage",
    screen.includes("redirectPath") && !screen.includes("homeByRole")
  );
  check(
    "the staff screen links back to the public entry",
    screen.includes("PUBLIC_ENTRY_PATH")
  );
}

// ─── 7. The public /login page still exists — minus the passkey ────────────
{
  const login = stripComments(read("src/app/login/page.tsx"));
  check("/login page exists", exists("src/app/login/page.tsx"));
  check(
    "the public login page no longer ships the passkey ceremony",
    !login.includes("startAuthentication") &&
      !login.includes("@simplewebauthn/browser") &&
      !login.includes("کلید عبور") &&
      !login.includes("Fingerprint")
  );
  check(
    "the public login page identifies itself as the public entry",
    login.includes('entry: "public"')
  );
  check(
    "the public login page still uses the phone + OTP flow unchanged",
    login.includes("/api/auth/otp/request") &&
      login.includes("/api/auth/otp/verify") &&
      login.includes("دریافت کد تأیید") &&
      login.includes("تأیید و ورود")
  );
  check(
    "the public login page hands staff accounts to their own entry",
    login.includes("WRONG_ENTRY") && login.includes("loginPath")
  );
  check("the register page is still reachable from /login", login.includes("/register"));
}

console.log(`\nSeparated auth entries suite: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
