// ─── WEB AUTHN / PASSKEY STORAGE ────────────────────────────────────────────
// Passkeys for Admin / Super Admin. Only PUBLIC key material and an opaque
// credential id are stored — never private keys, never biometric data.
//
// Backed by @simplewebauthn/server (maintained, standards-compliant). The
// server is the sole verifier; the tables here are only persistence.

import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

export const webauthnCredentials = pgTable(
  "user_webauthn_credentials",
  {
    /** Base64url credential id. This is the key that identifies the credential. */
    id: text("id").primaryKey(),
    /** Platform user id (users.id). Ownership is immutable to the user. */
    userId: text("user_id").notNull(),
    /** Base64url-encoded public key (CBOR). Never the private key. */
    publicKey: text("public_key").notNull(),
    /** Authenticator signature counter. Used for replay/credential cloning checks. */
    counter: integer("counter").notNull().default(0),
    /** Browser-declared transports (e.g. ["internal","usb"]). */
    transports: jsonb("transports").$type<string[]>().notNull().default([]),
    /** "singleDevice" or "multiDevice" from the attestation response. */
    deviceType: varchar("device_type", { length: 30 }).notNull().default("singleDevice"),
    /** Whether a multi-device credential is backed up (sync to iCloud/Google). */
    backedUp: boolean("backed_up").notNull().default(false),
    /** Human label shown when listing credentials. */
    name: varchar("name", { length: 100 }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_webauthn_credentials_user_id").on(table.userId),
    index("idx_webauthn_credentials_user_active").on(table.userId, table.revokedAt),
  ]
);

export const webauthnChallenges = pgTable(
  "webauthn_challenges",
  {
    id: text("id").primaryKey(),
    /** SHA-256 hex digest of the random challenge. The raw challenge is never stored. */
    challengeHash: varchar("challenge_hash", { length: 64 }).notNull(),
    /** Null for credential-creation (registration), set for login/step-up. */
    userId: text("user_id"),
    stepUpBinding: varchar("step_up_binding", { length: 64 }),
    purpose: varchar("purpose", { length: 30 }).notNull().default("register"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_webauthn_challenges_hash").on(table.challengeHash),
    index("idx_webauthn_challenges_user").on(table.userId),
    index("idx_webauthn_challenges_expires_at").on(table.expiresAt),
  ]
);
