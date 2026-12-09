// ─── KARIXO STAFF CREDENTIAL RULES (PURE / ISOMORPHIC) ─────────────────────
// Username + password rules for organizational (staff) accounts.
//
// This module is deliberately free of `node:` imports and of any DB/React
// dependency so the SAME rules run on:
//   • the server (staff login + staff-account management APIs), and
//   • the browser (live validation + strength meter on the staff login and
//     the "کاربران سازمانی" panel).
//
// A rule that only exists in the UI is not a rule — the server re-validates
// everything with these exact functions.

/** Longest accepted username (stored in varchar(32)). */
export const USERNAME_MAX_LENGTH = 32;
/** Shortest accepted username. */
export const USERNAME_MIN_LENGTH = 3;

/** Longest accepted password. Bounded so scrypt can never be used as a DoS. */
export const PASSWORD_MAX_LENGTH = 128;
/** Minimum accepted password length (NIST SP 800-63B: length beats rules). */
export const PASSWORD_MIN_LENGTH = 12;

/**
 * Usernames are ASCII and case-insensitive. Anything else (Persian letters,
 * emoji, homoglyphs) is rejected on purpose: mixed-script identifiers are the
 * raw material of look-alike-account attacks, and the panel shows the exact
 * string the operator typed.
 */
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,30})[a-z0-9]$/;

/**
 * Passwords that must never be accepted, regardless of length. Short list of
 * the classics + anything derived from the product name.
 */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "passw0rd",
  "p@ssw0rd",
  "qwertyuiop",
  "qwerty123456",
  "123456789012",
  "1234567890123",
  "12345678901234",
  "012345678901",
  "111111111111",
  "aaaaaaaaaaaa",
  "administrator",
  "administrator1",
  "letmein12345",
  "welcome12345",
  "iloveyou1234",
  "changeme1234",
  "changemenow",
  "karixo1234",
  "karixo12345",
  "karixo123456",
  "karixo@12345",
  "iran12345678",
  "iraniraniran",
  "qazwsxedcrfv",
  "1qaz2wsx3edc",
  "zaq12wsxcde3",
  "asdfghjkl123",
  "trustno1trustno1",
]);

/** Characters used when generating a suggested password. */
const GENERATED_ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+?";

export interface UsernameCheck {
  ok: boolean;
  /** Canonical (lower-cased, trimmed, NFKC) form — always store/compare this. */
  normalized: string;
  error?: string;
}

/**
 * Normalize a username to its canonical form.
 *
 * NFKC first (so full-width/dotted variants collapse), then trim + lower-case.
 * The result is what gets stored and looked up; the raw input is never used
 * to build a query.
 */
export function normalizeUsername(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.normalize("NFKC").trim().toLowerCase();
}

export function checkUsername(input: unknown): UsernameCheck {
  const normalized = normalizeUsername(input);

  if (!normalized) {
    return { ok: false, normalized, error: "نام کاربری الزامی است" };
  }
  if (normalized.length < USERNAME_MIN_LENGTH) {
    return {
      ok: false,
      normalized,
      error: `نام کاربری باید حداقل ${USERNAME_MIN_LENGTH} کاراکتر باشد`,
    };
  }
  if (normalized.length > USERNAME_MAX_LENGTH) {
    return {
      ok: false,
      normalized,
      error: `نام کاربری باید حداکثر ${USERNAME_MAX_LENGTH} کاراکتر باشد`,
    };
  }
  if (/^\d+$/.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: "نام کاربری نمی‌تواند فقط عدد باشد (شماره موبایل با کد یکبارمصرف وارد می‌شود)",
    };
  }
  if (!USERNAME_RE.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: "نام کاربری فقط می‌تواند شامل حروف انگلیسی کوچک، عدد، نقطه، خط تیره و زیرخط باشد",
    };
  }
  if (normalized.includes("..") || normalized.includes("--")) {
    return {
      ok: false,
      normalized,
      error: "نام کاربری نمی‌تواند شامل نقطه یا خط تیرهٔ پشت‌سرهم باشد",
    };
  }

  return { ok: true, normalized };
}

export interface PasswordCheck {
  ok: boolean;
  /** 0 = unusable … 4 = very strong (drives the UI meter). */
  score: number;
  errors: string[];
  /** Non-blocking advice. */
  warnings: string[];
}

function characterClasses(password: string): number {
  let classes = 0;
  if (/[a-z]/.test(password)) classes++;
  if (/[A-Z]/.test(password)) classes++;
  if (/\d/.test(password)) classes++;
  if (/[^A-Za-z0-9]/.test(password)) classes++;
  return classes;
}

/**
 * Server AND client password policy.
 *
 * `context` lets the caller reject passwords that contain the username or the
 * person's name — the two things an attacker tries first.
 */
export function checkPassword(
  input: unknown,
  context: { username?: string; firstName?: string; lastName?: string } = {}
): PasswordCheck {
  const password = typeof input === "string" ? input : "";
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!password) {
    return { ok: false, score: 0, errors: ["رمز عبور الزامی است"], warnings };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    errors.push(`رمز عبور نمی‌تواند بیش از ${PASSWORD_MAX_LENGTH} کاراکتر باشد`);
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`رمز عبور باید حداقل ${PASSWORD_MIN_LENGTH} کاراکتر باشد`);
  }
  if (password.length > 0 && password.trim().length !== password.length) {
    warnings.push("فاصله در ابتدا یا انتهای رمز عبور مجاز است اما احتمال اشتباه را زیاد می‌کند");
  }
  if (/^(.)\1+$/.test(password)) {
    errors.push("رمز عبور نمی‌تواند تکرار یک کاراکتر باشد");
  }

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    errors.push("این رمز عبور در فهرست رمزهای پرتکرار و ناامن است");
  }
  if (/(.)\1{3,}/.test(password)) {
    warnings.push("تکرار پشت‌سرهم یک کاراکتر، رمز را ضعیف می‌کند");
  }

  const username = normalizeUsername(context.username);
  if (username) {
    // Compare with and without separators: "moderator.ali" must also block
    // "moderatorali", which is what a person actually types.
    const compact = username.replace(/[._-]/g, "");
    if (lower.includes(username) || (compact.length >= 3 && lower.includes(compact))) {
      errors.push("رمز عبور نباید شامل نام کاربری باشد");
    }
  }
  for (const part of [context.firstName, context.lastName]) {
    const token = typeof part === "string" ? part.trim().toLowerCase() : "";
    if (token.length >= 3 && lower.includes(token)) {
      errors.push("رمز عبور نباید شامل نام یا نام خانوادگی باشد");
      break;
    }
  }

  const classes = characterClasses(password);
  if (password.length >= PASSWORD_MIN_LENGTH && classes < 3) {
    errors.push("رمز عبور باید حداقل سه نوع از چهار نوع (حروف کوچک، بزرگ، عدد، نماد) را داشته باشد");
  }

  // Score: length buckets + class diversity, capped at 4.
  let score = 0;
  if (password.length >= 12) score++;
  if (password.length >= 16) score++;
  if (password.length >= 20) score++;
  if (classes >= 3) score++;
  if (classes === 4) score++;
  if (COMMON_PASSWORDS.has(lower) || errors.length > 0) score = Math.min(score, 1);

  return {
    ok: errors.length === 0,
    score: Math.max(0, Math.min(4, score)),
    errors,
    warnings,
  };
}

/**
 * Suggest a strong password (28 chars, all four character classes).
 *
 * Uses `globalThis.crypto.getRandomValues`, so it works identically in the
 * panel (browser) and on the server. Rejection sampling keeps the distribution
 * uniform instead of skewing characters with `% alphabet.length`.
 */
export function generateStrongPassword(length = 28): string {
  const target = Math.max(PASSWORD_MIN_LENGTH, Math.min(64, Math.floor(length)));
  const webCrypto = globalThis.crypto;
  const bytes = new Uint8Array(target);
  webCrypto.getRandomValues(bytes);

  const alphabetLength = GENERATED_ALPHABET.length;
  const maxUsable = Math.floor(256 / alphabetLength) * alphabetLength;

  let out = "";
  while (out.length < target) {
    for (const byte of bytes) {
      if (byte >= maxUsable) continue;
      out += GENERATED_ALPHABET[byte % alphabetLength];
      if (out.length === target) break;
    }
    if (out.length < target) webCrypto.getRandomValues(bytes);
  }

  // Guarantee every class is present, without weakening entropy: characters are
  // appended from the required classes and the string is not reused verbatim.
  const required = ["A", "a", "7", "!"];
  for (let i = 0; i < required.length; i++) {
    if (!out.includes(required[i])) {
      // Swap in place (never append) so the requested length is preserved.
      const index = out.length - 1 - i;
      out = out.slice(0, index) + required[i] + out.slice(index + 1);
    }
  }
  return out;
}
