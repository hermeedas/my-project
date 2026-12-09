// ─── KARIXO AUTH ENTRY REGISTRY (SINGLE SOURCE OF TRUTH) ───────────────────
// Every login screen on the platform is a named "entry". Separating the
// entries lets each audience reach authentication through its own address,
// with its own copy, its own allowed roles and its own policy:
//
//   /login                     → public      (client, specialist)   phone + OTP
//   /admin/login               → admin       (all staff roles)      username + password
//   /super-admin/login         → super-admin (super_admin)          username + password
//   /moderator/login           → moderator   (moderator, admin, super_admin)
//   /finance/login             → finance     (financial_manager, admin, super_admin)
//   /support/desk/login        → support     (support_agent, admin, super_admin)
//
// This module is intentionally PURE and DEPENDENCY-FREE (types only, no DB,
// no React, no Next internals) because it is imported by:
//   • the edge proxy            (must stay bundle-safe — see proxy-bundle test)
//   • the server page guard     (src/app/api/_lib/page-guard.ts)
//   • the auth API routes       (OTP / staff password / recovery verify)
//   • the login screens         (browser + server components)
//
// Security contract enforced by the API routes:
//   • an account may only obtain a session through an entry that lists its
//     role — a staff account posting to the public entry, or a client posting
//     to a staff entry, is rejected with `WRONG_ENTRY` AFTER the credential has
//     been verified (so it is never an account-existence oracle).
//   • every entry declares exactly ONE credential type (`credential`). A phone
//     number is not a staff credential and a password is not a public
//     credential: the two login paths can never be mixed, and no endpoint
//     accepts a credential the entry does not declare.
//   • the public entry never offers a passkey: passkeys are a staff *step-up*
//     factor for sensitive actions (see `/api/auth/stepup/webauthn/*`).

import type { Role } from "./rbac";

export type AuthEntryKey =
  | "public"
  | "admin"
  | "super-admin"
  | "moderator"
  | "finance"
  | "support";

/** Every privileged (non-public) role. Mirrors the staff TOTP role list. */
export const STAFF_ROLES: readonly Role[] = [
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
];

export interface AuthEntryDefinition {
  key: AuthEntryKey;
  /** Canonical login URL. Must be unique across the registry. */
  path: string;
  /** `true` for organizational (staff) entries. */
  staff: boolean;
  /** Roles that may authenticate through this entry. */
  roles: readonly Role[];
  /** Short label rendered as a pill on the login screen. */
  label: string;
  /** Heading of the login card. */
  title: string;
  /** Supporting line under the card heading. */
  subtitle: string;
  /** Hero (right column) supporting line. */
  heroSubtitle: string;
  /** Hero third line. */
  heroTagline: string;
  /**
   * The ONLY credential this entry accepts.
   *
   *   "phone-otp"         → public entry: phone + SMS code (clients/specialists)
   *   "username-password" → staff entry: username + password (+ TOTP when the
   *                         account has an authenticator enrolled)
   *
   * The value is enforced server-side: `POST /api/auth/staff/login` refuses a
   * non-staff entry, and `POST /api/auth/otp/verify` refuses a staff role. There
   * is no endpoint that accepts both credential types, so the two audiences can
   * never authenticate through each other's screen.
   */
  credential: AuthEntryCredential;
}

export type AuthEntryCredential = "phone-otp" | "username-password";

export const PUBLIC_ENTRY_PATH = "/login";

const PUBLIC_ENTRY: AuthEntryDefinition = {
  key: "public",
  path: PUBLIC_ENTRY_PATH,
  staff: false,
  roles: ["client", "specialist"],
  label: "ورود عمومی",
  title: "ورود به حساب",
  subtitle: "شماره موبایل خود را وارد کنید",
  heroSubtitle: "پلتفرم هوشمند خدمات تخصصی",
  heroTagline: "ارتباط امن، پرداخت مطمئن، اجرای حرفه‌ای خدمات",
  credential: "phone-otp",
};

export const AUTH_ENTRIES: Readonly<Record<AuthEntryKey, AuthEntryDefinition>> = {
  public: PUBLIC_ENTRY,
  admin: {
    key: "admin",
    path: "/admin/login",
    staff: true,
    // Managers only. Every other audience has its own door below, so a
    // moderator/finance/support account is never authenticated here — it is
    // pointed at its own entry instead. `super_admin` keeps this door because
    // it owns the platform-wide admin panel.
    roles: ["admin", "super_admin"],
    label: "مدیریت",
    title: "ورود مدیران",
    subtitle: "این ورودی مخصوص مدیران و کارکنان کاریکسو است",
    heroSubtitle: "ورودی اختصاصی مدیریت",
    heroTagline: "دسترسی سازمانی، جدا از ورود عمومی کاربران",
    credential: "username-password",
  },
  "super-admin": {
    key: "super-admin",
    path: "/super-admin/login",
    staff: true,
    roles: ["super_admin"],
    label: "مدیر ارشد",
    title: "ورود مدیر ارشد",
    subtitle: "این ورودی فقط برای مدیر ارشد سامانه است",
    heroSubtitle: "ورودی اختصاصی مدیر ارشد",
    heroTagline: "کنترل کامل سامانه، تنها با احراز هویت مدیر ارشد",
    credential: "username-password",
  },
  moderator: {
    key: "moderator",
    path: "/moderator/login",
    staff: true,
    roles: ["moderator"],
    label: "نظارت",
    title: "ورود ناظران",
    subtitle: "این ورودی مخصوص تیم نظارت و بازبینی محتواست",
    heroSubtitle: "ورودی اختصاصی تیم نظارت",
    heroTagline: "بازبینی محتوا، رسیدگی به گزارش‌ها و کنترل کیفیت",
    credential: "username-password",
  },
  finance: {
    key: "finance",
    path: "/finance/login",
    staff: true,
    roles: ["financial_manager"],
    label: "مالی",
    title: "ورود مدیران مالی",
    subtitle: "این ورودی مخصوص واحد مالی و تسویه‌هاست",
    heroSubtitle: "ورودی اختصاصی واحد مالی",
    heroTagline: "اسکرو، تسویه و گزارش‌های مالی در یک محیط ایزوله",
    credential: "username-password",
  },
  support: {
    key: "support",
    path: "/support/desk/login",
    staff: true,
    roles: ["support_agent"],
    label: "پشتیبانی",
    title: "ورود تیم پشتیبانی",
    subtitle: "این ورودی مخصوص میز پشتیبانی کاریکسوست",
    heroSubtitle: "ورودی اختصاصی میز پشتیبانی",
    heroTagline: "تیکت‌ها، گفتگوها و پیگیری درخواست کاربران",
    credential: "username-password",
  },
};

/** Ordered list (stable for UI rendering). */
export const AUTH_ENTRY_LIST: readonly AuthEntryDefinition[] = [
  AUTH_ENTRIES.public,
  AUTH_ENTRIES.admin,
  AUTH_ENTRIES["super-admin"],
  AUTH_ENTRIES.moderator,
  AUTH_ENTRIES.finance,
  AUTH_ENTRIES.support,
];

/** Canonical entry that OWNS each role. Staff roles never fall back to /login. */
export const ROLE_ENTRY: Readonly<Record<Role, AuthEntryKey>> = {
  guest: "public",
  client: "public",
  specialist: "public",
  moderator: "moderator",
  support_agent: "support",
  financial_manager: "finance",
  admin: "admin",
  super_admin: "super-admin",
};

export function isAuthEntryKey(value: unknown): value is AuthEntryKey {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(AUTH_ENTRIES, value)
  );
}

/** Resolve an entry by key, falling back to the public entry. */
export function authEntry(key: AuthEntryKey | string | null | undefined): AuthEntryDefinition {
  return isAuthEntryKey(key) ? AUTH_ENTRIES[key] : AUTH_ENTRIES.public;
}

/** The entry that owns `role` (its canonical login screen). */
export function entryForRole(role: Role | string | null | undefined): AuthEntryDefinition {
  const key = (role && ROLE_ENTRY[role as Role]) || "public";
  return AUTH_ENTRIES[key as AuthEntryKey];
}

/** Canonical login URL for a role. Unknown/guest roles go to /login. */
export function loginPathForRole(role: Role | string | null | undefined): string {
  return entryForRole(role).path;
}

/**
 * True when `role` is allowed to authenticate through `entry`.
 * Wrong-entry attempts are rejected server-side with WRONG_ENTRY.
 */
export function entryAllowsRole(
  entry: AuthEntryKey | string | null | undefined,
  role: Role | string | null | undefined
): boolean {
  if (!role || !isAuthEntryKey(entry)) return false;
  return authEntry(entry).roles.includes(role as Role);
}

/** True when the key names an organizational (staff) entry. */
export function isStaffEntry(entry: AuthEntryKey | string | null | undefined): boolean {
  return isAuthEntryKey(entry) && AUTH_ENTRIES[entry].staff;
}

/** True when the role belongs to the staff (non-public) audience. */
export function isStaffRole(role: Role | string | null | undefined): boolean {
  return !!role && STAFF_ROLES.includes(role as Role);
}

/**
 * True when `role` must authenticate with a username + password and can never
 * obtain a session from the public phone+OTP entry.
 */
export function roleRequiresPassword(role: Role | string | null | undefined): boolean {
  return isStaffRole(role);
}

/** The entry that owns a role, used to point a user at the right screen. */
export function entryPathForRole(role: Role | string | null | undefined): string {
  return entryForRole(role).path;
}

/** Credential type accepted by an entry (unknown → public phone+OTP). */
export function entryCredential(
  entry: AuthEntryKey | string | null | undefined
): AuthEntryCredential {
  return authEntry(entry).credential;
}

/** True when this entry exists to authenticate organizational (staff) accounts. */
export function isPasswordEntry(entry: AuthEntryKey | string | null | undefined): boolean {
  return isAuthEntryKey(entry) && AUTH_ENTRIES[entry].credential === "username-password";
}

/** All organizational entry paths (used by the edge proxy to exempt its logins). */
export function passwordEntryPaths(): string[] {
  return AUTH_ENTRY_LIST.filter((entry) => entry.credential === "username-password").map(
    (entry) => entry.path
  );
}

/** All staff entry paths (used by the edge proxy to exempt its own logins). */
export function staffEntryPaths(): string[] {
  return passwordEntryPaths();
}

/** Normalize a URL pathname: strip query/trailing slash (keeps the root "/"). */
function normalizePath(pathname: string): string {
  if (!pathname) return "/";
  const withoutQuery = pathname.split("?")[0].split("#")[0];
  if (withoutQuery.length > 1 && withoutQuery.endsWith("/")) {
    return withoutQuery.replace(/\/+$/, "") || "/";
  }
  return withoutQuery;
}

/** The entry whose `path` is exactly this URL, or null. */
export function entryForLoginPath(pathname: string): AuthEntryDefinition | null {
  const normalized = normalizePath(pathname);
  return AUTH_ENTRY_LIST.find((entry) => entry.path === normalized) ?? null;
}

/**
 * Private page areas and the entry that owns them.
 *
 * A guest opening a private page is bounced to the entry below — never to a
 * shared `/login` — so the login screen and the area it unlocks belong to the
 * same audience. Longest prefix wins.
 */
export const PRIVATE_AREA_ENTRIES: readonly {
  prefix: string;
  entry: AuthEntryKey;
}[] = [
  { prefix: "/super-admin", entry: "super-admin" },
  { prefix: "/support/desk", entry: "support" },
  { prefix: "/moderator", entry: "moderator" },
  { prefix: "/finance", entry: "finance" },
  { prefix: "/admin", entry: "admin" },
  { prefix: "/client", entry: "public" },
  { prefix: "/specialist", entry: "public" },
  { prefix: "/profile", entry: "public" },
  { prefix: "/chat", entry: "public" },
  { prefix: "/notifications", entry: "public" },
  { prefix: "/requests", entry: "public" },
];

function pathMatchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** The entry that guards a private page, or null for public pages. */
export function entryForPrivatePath(
  pathname: string
): AuthEntryDefinition | null {
  const normalized = normalizePath(pathname);
  // A login screen itself is never "guarded" by the area above it.
  if (entryForLoginPath(normalized)) return null;

  let best: { prefix: string; entry: AuthEntryKey } | null = null;
  for (const area of PRIVATE_AREA_ENTRIES) {
    if (!pathMatchesPrefix(normalized, area.prefix)) continue;
    if (!best || area.prefix.length > best.prefix.length) best = area;
  }
  return best ? AUTH_ENTRIES[best.entry] : null;
}
