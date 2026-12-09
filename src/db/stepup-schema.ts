// ─── SENSITIVE ACTION STEP-UP ASSURANCE ────────────────────────────────────
// Server-enforced freshness record. A mutation classified as sensitive must
// first prove a fresh second factor (passkey or TOTP) within the window.

import {
  index,
  pgTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

export const authStepUps = pgTable(
  "auth_step_ups",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** Null only on grants issued before session binding was introduced. */
    sessionId: text("session_id"),
    roleAtVerification: text("role_at_verification"),
    intentHash: varchar("intent_hash", { length: 64 }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    /** Factor that produced this assurance. */
    method: varchar("method", { length: 20 }).notNull(),
    /** Assurance level granted: "webauthn" | "totp" | "recovery". */
    assurance: varchar("assurance", { length: 20 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: varchar("ip_address", { length: 50 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_auth_step_ups_user_active").on(table.userId, table.expiresAt),
    index("idx_auth_step_ups_expires_at").on(table.expiresAt),
  ]
);
