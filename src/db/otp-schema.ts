import {
  pgTable,
  uuid,
  varchar,
  integer,
  timestamp,
  text,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// ─── OTP CHALLENGES ────────────────────────────────────────────────────────
// Dedicated OTP storage, separated from the users table.
//
// The digest is HMAC-SHA256 (see otp-crypto.ts). Plaintext codes are never
// written here. `code` is a leftover nullable column from the pre-HMAC
// schema and is no longer written.

export const otpChallenges = pgTable(
  "otp_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phone: varchar("phone", { length: 15 }).notNull(),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    purpose: varchar("purpose", { length: 30 }).notNull().default("login"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_otp_challenges_phone").on(table.phone),
    index("idx_otp_challenges_expires_at").on(table.expiresAt),
    index("idx_otp_challenges_phone_active").on(table.phone, table.expiresAt),
  ]
);

// ─── RECOVERY CODES (P10) ─────────────────────────────────────────────────
// Single-use backup codes for OTP phone login (escape hatch when SMS is
// unavailable). Only HMAC-SHA256 digests are stored — plaintext codes are
// shown exactly once at generation and never persisted. Single-use is
// enforced by an atomic UPDATE … WHERE used_at IS NULL claim.

export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("idx_recovery_codes_hash_unique").on(table.codeHash),
    index("idx_recovery_codes_user").on(table.userId),
  ]
);

// ─── TOTP SECRETS (P10) ───────────────────────────────────────────────────
// One row per enrolled user. The secret is encrypted at rest with a key
// derived from the OTP HMAC secret (see src/services/otp/totp.ts); the row
// only ever stores the ciphertext + enrollment metadata. `enabled_at` NULL
// means enrollment is pending first verification (the secret was shown once
// and must be confirmed with a valid token before it takes effect).

export const totpSecrets = pgTable(
  "totp_secrets",
  {
    userId: text("user_id").primaryKey(),
    secretEncrypted: text("secret_encrypted").notNull(),
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
  }
);
