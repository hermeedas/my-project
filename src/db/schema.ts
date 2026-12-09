import {
  pgTable,
  pgView,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  decimal,
  boolean,
  timestamp,
  jsonb,
  date,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ─── ENUMS ──────────────────────────────────────────────────────────────────

export const userRoleEnum = pgEnum("user_role", [
  "guest",
  "client",
  "specialist",
  "moderator",
  "support_agent",
  "financial_manager",
  "admin",
  "super_admin",
]);

export const verificationStatusEnum = pgEnum("verification_status", [
  "pending",
  "approved",
  "rejected",
  "under_review",
  "verified",
  "expired",
  "suspended",
  "not_started",
]);

export const requestStatusEnum = pgEnum("request_status", [
  "created",
  "waiting_for_offers",
  "offers_received",
  "specialist_selected",
  "waiting_payment",
  "payment_confirmed",
  "contact_unlocked",
  "service_started",
  "service_completed",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
  "disputed",
  "cancelled",
]);

export const offerStatusEnum = pgEnum("offer_status", [
  "pending",
  "accepted",
  "rejected",
  "withdrawn",
  "expired",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "created",
  "payment_pending",
  "paid",
  "held_in_escrow",
  "service_completed",
  "release_requested",
  "settled",
  "refunded",
  "disputed",
  "cancelled",
  "failed",
  "refund_requested",
  "refund_processing",
  "partially_refunded",
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "online_gateway",
  "cash",
  "manual_settlement",
]);

export const disputeStatusEnum = pgEnum("dispute_status", [
  "opened",
  "under_review",
  "waiting_evidence",
  "decision_made",
  "closed",
  "evidence_requested",
  "decision_pending",
  "resolved_customer",
  "resolved_specialist",
  "partially_resolved",
]);

export const ticketStatusEnum = pgEnum("ticket_status", [
  "open",
  "in_progress",
  "waiting_user",
  "resolved",
  "closed",
]);

export const settlementStatusEnum = pgEnum("settlement_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const refundStatusEnum = pgEnum("refund_status", [
  "requested",
  "under_review",
  "approved",
  "rejected",
  "completed",
  "processing",
  "failed",
]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "info",
  "success",
  "warning",
  "error",
  "chat",
  "payment",
  "verification",
  "request",
  "offer",
  "system",
]);

// ─── BOOKING ENUMS ──────────────────────────────────────────────────────────
export const bookingStatusEnum = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "payment_pending",
  "paid",
  "in_progress",
  "completed",
  "cancelled",
  "rejected",
  "expired",
  "disputed",
  "no_show",
  // Already installed by drizzle/0015_booking_hardening.sql.
  "waiting_confirmation",
  "customer_confirmed",
  "waiting_settlement",
  "settled",
]);

export const bookingTypeEnum = pgEnum("booking_type", [
  "direct",
  "approval_required",
  "no_booking",
]);

export const dayOfWeekEnum = pgEnum("day_of_week", [
  "saturday",
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
]);

export const bookingServiceCategoryEnum = pgEnum("booking_service_category", [
  "appointment",
  "consultation",
  "inspection",
  "project_meeting",
  // ── Service-specific workflows, added by 0032 (additive; existing rows keep
  //    their value). Every one is DERIVED server-side by
  //    src/db/service-workflow.ts from the canonical taxonomy + risk classifier
  //    — never supplied by a client. See that module for the audited rule set
  //    and the 901-service distribution.
  "project",     // deliverable-based, multi-session (design, development, renovation)
  "shift",       // continuous on-site presence (nursing, childcare, guarding)
  "multi_day",   // trips and tours
  "no_booking",
]);

export const bookingModeEnum = pgEnum("booking_mode", [
  "direct_booking",
  "approval_required",
  "consultation_only",
  "disabled",
]);

export const verificationLevelEnum = pgEnum("verification_level", [
  "BASIC",
  "VERIFIED",
  "PROFESSIONALLY_VERIFIED",
  "TRUSTED",
]);

// Per-service qualification — "what a specialist may do" (identity is the entry gate).
export const serviceQualificationStatusEnum = pgEnum("service_qualification_status", [
  "pending",
  "approved",
  "rejected",
  "suspended",
  "review_required",
]);

// How a per-service qualification was obtained.
export const qualificationPathEnum = pgEnum("qualification_path", [
  "documented",
  "experiential",
  "legacy",
  "auto",
]);

export const trustLevelEnum = pgEnum("trust_level", [
  "NEW",
  "NORMAL",
  "RELIABLE",
  "TRUSTED",
  "LIMITED",
  "SUSPENDED",
]);

export const appealStatusEnum = pgEnum("appeal_status", [
  "PENDING",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
]);

export const disputeFaultEnum = pgEnum("dispute_fault", [
  "customer_fault",
  "specialist_fault",
  "mutual",
  "no_fault",
  "unresolved",
]);

export const paymentModeEnum = pgEnum("payment_mode", [
  "full",
  "milestone",
  "post_completion",
]);

export const contactUnlockRuleEnum = pgEnum("contact_unlock_rule", [
  "on_payment",
  "on_contract",
  "on_first_milestone",
  "never",
]);

export const ledgerDirectionEnum = pgEnum("ledger_direction", [
  "debit",
  "credit",
]);

export const financialAdjustmentStatusEnum = pgEnum("financial_adjustment_status", [
  "pending_approval",
  "approved",
  "rejected",
  "posted",
]);

// ─── USERS TABLE ────────────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    phone: varchar("phone", { length: 15 }).notNull().unique(),
    email: varchar("email", { length: 255 }),
    /**
     * Organizational (staff) login name. NULL for every public account —
     * clients and specialists authenticate with phone + OTP only. Always
     * stored in its canonical form (`normalizeUsername`), so lookups are a
     * plain indexed equality match.
     */
    username: varchar("username", { length: 32 }),
    /** Staff must pick a new password on the next successful login. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    firstName: varchar("first_name", { length: 100 }),
    lastName: varchar("last_name", { length: 100 }),
    avatarUrl: text("avatar_url"),
    role: userRoleEnum("role").notNull().default("client"),
    isActive: boolean("is_active").notNull().default(true),
    isVerified: boolean("is_verified").notNull().default(false),
    /** Incremented by the DB trigger whenever the platform role changes. */
    identityRoleEpoch: integer("identity_role_epoch").notNull().default(0),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    // ── Terms & Conditions acceptance (tracked per user, versioned) ──────
    acceptedTerms: boolean("accepted_terms").notNull().default(false),
    termsVersion: varchar("terms_version", { length: 20 }),
    termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_users_phone").on(table.phone),
    // Staff usernames are unique platform-wide (NULLs are not compared, so the
    // millions of public accounts are unaffected).
    uniqueIndex("idx_users_username_unique").on(table.username),
    index("idx_users_role").on(table.role),
    index("idx_users_created_at").on(table.createdAt),
    index("idx_users_deleted_at").on(table.deletedAt),
    index("idx_users_suspended_at").on(table.suspendedAt),
  ]
);

// Credential verifier and lockout fields live in a separate, function-only
// PostgreSQL table rather than the general account row.
export const userAuthCredentials = pgTable("user_auth_credentials", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  passwordHash: varchar("password_hash", { length: 255 }),
  passwordUpdatedAt: timestamp("password_updated_at", { withTimezone: true }),
  failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── CLIENT PROFILES ────────────────────────────────────────────────────────

export const clientProfiles = pgTable("client_profiles", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  nationalCode: varchar("national_code", { length: 10 }),
  birthDate: timestamp("birth_date", { withTimezone: true }),
  provinceId: text("province_id").references(() => provinces.id),
  cityId: text("city_id").references(() => cities.id),
  address: text("address"),
  postalCode: varchar("postal_code", { length: 10 }),
  totalRequests: integer("total_requests").notNull().default(0),
  totalSpent: decimal("total_spent", { precision: 15, scale: 2 })
    .notNull()
    .default("0"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_client_profiles_city_id").on(table.cityId),
    index("idx_client_profiles_province_id").on(table.provinceId),
  ]
);

// ─── SPECIALIST PROFILES ────────────────────────────────────────────────────

export const specialistProfiles = pgTable("specialist_profiles", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  provinceId: text("province_id").references(() => provinces.id),
  cityId: text("city_id").references(() => cities.id),
  bio: text("bio"),
  experienceYears: integer("experience_years").notNull().default(0),
  skills: jsonb("skills").$type<string[]>().notNull().default([]),
  verificationStatus: verificationStatusEnum("verification_status")
    .notNull()
    .default("pending"),
  rating: decimal("rating", { precision: 3, scale: 2 }).notNull().default("0"),
  totalReviews: integer("total_reviews").notNull().default(0),
  completedJobs: integer("completed_jobs").notNull().default(0),
  cancelledJobs: integer("cancelled_jobs").notNull().default(0),
  responseTimeMinutes: integer("response_time_minutes"),
  isAvailable: boolean("is_available").notNull().default(true),
  maxTravelDistance: integer("max_travel_distance"),
  // Professional pricing (Toman).
  minProjectPrice: decimal("min_project_price", { precision: 15, scale: 2 }),
  hourlyRate: decimal("hourly_rate", { precision: 15, scale: 2 }),
  // Working hours availability: e.g. { days: ["saturday", ...], start: "09:00", end: "18:00" }.
  workHours: jsonb("work_hours").$type<{
    days: string[];
    start: string;
    end: string;
  } | null>(),
  // Previous work history entries: { title, period, description }[].
  workHistory: jsonb("work_history")
    .$type<Array<{ title: string; period: string; description: string }>>()
    .notNull()
    .default([]),
  // Derived trust score (0-100), recomputed server-side on profile updates.
  trustScore: integer("trust_score").notNull().default(0),
  verificationLevel: verificationLevelEnum("verification_level").notNull().default("BASIC"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_specialist_profiles_city_id").on(table.cityId),
    index("idx_specialist_profiles_province_id").on(table.provinceId),
  ]
);

// Identity, contact, financial-policy, and operational state are separated
// from the marketplace-readable specialist profile and protected by owner RLS.
export const specialistPrivateProfiles = pgTable("specialist_private_profiles", {
  specialistId: text("specialist_id").primaryKey().references(() => specialistProfiles.id, { onDelete: "cascade" }),
  nationalCode: varchar("national_code", { length: 10 }),
  birthDate: timestamp("birth_date", { withTimezone: true }),
  address: text("address"),
  commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }),
  trustFactors: jsonb("trust_factors").$type<Record<string, unknown>>().default({}),
  verificationLevelUpdatedAt: timestamp("verification_level_updated_at", { withTimezone: true }),
  profileCompletionScore: integer("profile_completion_score").notNull().default(0),
  onboardingState: jsonb("onboarding_state").$type<{
    step?: "identity" | "services" | "documents" | "complete" | null;
    completedSteps?: string[];
    serviceSelectedAt?: string | null;
    dismissedAt?: string | null;
  }>().notNull().default({}),
  accountAgeDays: integer("account_age_days").notNull().default(0),
  lastVerificationAt: timestamp("last_verification_at", { withTimezone: true }),
  trustLevel: trustLevelEnum("trust_level").notNull().default("NEW"),
  trustScoreUpdatedAt: timestamp("trust_score_updated_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── PROVINCES ─────────────────────────────────────────────────────────────

export const provinces = pgTable("provinces", {
  id: text("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── CITIES ─────────────────────────────────────────────────────────────────

export const cities = pgTable("cities", {
  id: text("id").primaryKey(),
  provinceId: text("province_id")
    .notNull()
    .references(() => provinces.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_cities_province_id").on(table.provinceId),
  ]
);

// ─── CATEGORIES ─────────────────────────────────────────────────────────────

export const categories = pgTable("categories", {
  id: text("id").primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 200 }).notNull().unique(),
  description: text("description"),
  icon: varchar("icon", { length: 100 }),
  imageUrl: text("image_url"),
  parentId: text("parent_id").references((): any => categories.id),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }),
  // Presentation/SEO metadata as JSON: { keywords?: string[], nameEn?: string,
  // description?: string }. Catalog semantics (existence, hierarchy, activation)
  // live in columns, never here — see drizzle/0099_catalog_groups_and_attributes.
  attributes: jsonb("attributes").$type<Record<string, any>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_categories_parent_id").on(table.parentId),
  ]
);

// ─── SERVICES ───────────────────────────────────────────────────────────────

export const services = pgTable("services", {
  id: text("id").primaryKey(),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 300 }).notNull(),
  slug: varchar("slug", { length: 300 }).notNull(),
  description: text("description"),
  imageUrl: text("image_url"),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  minPrice: decimal("min_price", { precision: 15, scale: 2 }),
  maxPrice: decimal("max_price", { precision: 15, scale: 2 }),
  attributes: jsonb("attributes").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_services_category_id").on(table.categoryId),
  ]
);

// ─── SPECIALIST SERVICES (many-to-many) ─────────────────────────────────────

export const specialistServices = pgTable(
  "specialist_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    serviceId: text("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    price: decimal("price", { precision: 15, scale: 2 }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_specialist_services_service_id").on(table.serviceId),
    uniqueIndex("idx_specialist_service_unique").on(
      table.specialistId,
      table.serviceId
    ),
  ]
);

// ─── SERVICE QUALIFICATIONS — per-service claim qualification ───────────────
// One row per (specialistId, serviceId). Identity verification
// (specialist_profiles.verification_status) is the entry gate; this table is
// the atomic unit of "what a specialist may do". Status is server-authoritative
// (never derived from client-supplied input or forged badges).
export const specialistServiceQualifications = pgTable(
  "specialist_service_qualifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    serviceId: text("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    status: serviceQualificationStatusEnum("status").notNull().default("pending"),
    path: qualificationPathEnum("path").notNull().default("legacy"),
    // What backs this qualification (work history, portfolio, references,
    // approved documents, order history, test results). Never raw document
    // URLs or PII — only references/counters safe for admin display.
    evidenceSummary: jsonb("evidence_summary").$type<Record<string, any>>().notNull().default({}),
    reviewNote: text("review_note"),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    // License validity for CRITICAL (requiresLicense) services.
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_ssq_specialist_service_unique").on(
      table.specialistId,
      table.serviceId
    ),
    index("idx_ssq_specialist_id").on(table.specialistId),
    index("idx_ssq_service_id").on(table.serviceId),
    index("idx_ssq_status").on(table.status),
    index("idx_ssq_reviewed_by").on(table.reviewedBy),
  ]
);

// ─── SERVICE RISK OVERRIDES — the ONLY admin decision point for risk ──────
// For the selection + admin path, PostgreSQL is the source of truth of the
// catalog. Seeded taxonomy services keep the deterministic classifier in
// src/db/service-risk.ts unless an override row exists; services created via
// the admin API REQUIRE such a row (enforced in the create endpoint's
// transaction), so a new specialty can never enter the system with a guessed
// risk level. Overrides govern future evaluations and display only — past
// qualification decisions are never rewritten.
export const serviceRiskOverrides = pgTable(
  "service_risk_overrides",
  {
    serviceId: text("service_id")
      .primaryKey()
      .references(() => services.id, { onDelete: "cascade" }),
    riskLevel: varchar("risk_level", { length: 10 }).notNull(),
    requiresLicense: boolean("requires_license").notNull().default(false),
    reasonFa: text("reason_fa").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_service_risk_overrides_risk_level").on(table.riskLevel),
    index("idx_service_risk_overrides_created_by").on(table.createdBy),
  ]
);

// ─── SKILLS UNMAPPED — preservation for legacy free-text skills ───────────
// Free-text `specialist_profiles.skills` entries are not selectable anymore;
// the deterministic migration maps what it can and preserves the rest here.
// Nothing is deleted and nothing is guessed; an admin maps or discards each
// row explicitly.
export const specialistSkillsUnmapped = pgTable(
  "specialist_skills_unmapped",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    rawSkill: text("raw_skill").notNull(),
    status: varchar("status", { length: 20 }).notNull().default("unmapped"),
    mappedServiceId: text("mapped_service_id").references(() => services.id, {
      onDelete: "set null",
    }),
    reviewNote: text("review_note"),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_specialist_skills_unmapped_unique").on(
      table.specialistId,
      table.rawSkill
    ),
    index("idx_specialist_skills_unmapped_status").on(table.status),
    index("idx_specialist_skills_unmapped_mapped_service_id").on(table.mappedServiceId),
    index("idx_specialist_skills_unmapped_reviewed_by").on(table.reviewedBy),
  ]
);

// ─── REQUESTS ───────────────────────────────────────────────────────────────

export const requests = pgTable("requests", {
  id: text("id").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => clientProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id),
  serviceId: text("service_id").references(() => services.id),
  title: varchar("title", { length: 500 }).notNull(),
  description: text("description").notNull(),
  provinceId: text("province_id").references(() => provinces.id),
  cityId: text("city_id").references(() => cities.id),
  address: text("address"),
  budgetMin: decimal("budget_min", { precision: 15, scale: 2 }),
  budgetMax: decimal("budget_max", { precision: 15, scale: 2 }),
  preferredDate: timestamp("preferred_date", { withTimezone: true }),
  status: requestStatusEnum("status").notNull().default("created"),
  selectedSpecialistId: text("selected_specialist_id").references(
    () => specialistProfiles.id
  ),
  selectedOfferId: text("selected_offer_id"),
  attachments: jsonb("attachments").$type<string[]>().notNull().default([]),
  isUrgent: boolean("is_urgent").notNull().default(false),
  offerCount: integer("offer_count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  // ── Service completion (specialist primary actor) ──────────────────────
  completionNote: text("completion_note"),
  completionEvidence: jsonb("completion_evidence").$type<string[]>().notNull().default([]),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  },
  (table) => [
    index("idx_requests_category_id").on(table.categoryId),
    index("idx_requests_city_id").on(table.cityId),
    index("idx_requests_client_id").on(table.clientId),
    index("idx_requests_province_id").on(table.provinceId),
    index("idx_requests_selected_specialist_id").on(table.selectedSpecialistId),
    index("idx_requests_service_id").on(table.serviceId),
    index("idx_requests_user_id").on(table.userId),
    index("idx_requests_status").on(table.status),
    index("idx_requests_created_at").on(table.createdAt),
  ]
);

/** Safe public marketplace projection; direct access to private request rows is owner/participant scoped. */
export const marketplaceRequests = pgView("karixo_marketplace_requests", {
  id: text("id").notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  description: text("description").notNull(),
  categoryId: text("category_id").notNull(),
  serviceId: text("service_id"),
  provinceId: text("province_id"),
  cityId: text("city_id"),
  budgetMin: decimal("budget_min", { precision: 15, scale: 2 }),
  budgetMax: decimal("budget_max", { precision: 15, scale: 2 }),
  isUrgent: boolean("is_urgent").notNull(),
  offerCount: integer("offer_count").notNull(),
  liveOfferCount: integer("live_offer_count").notNull(),
  status: requestStatusEnum("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  preferredDate: timestamp("preferred_date", { withTimezone: true }),
}).existing();

/**
 * Safe public projection of the `users` rows that back a listed specialist.
 *
 * `users` is identity-bound by 0102, so an unauthenticated reader cannot join
 * it directly — that is what made the public directory render empty. Adding a
 * "publicly listed" branch to the RLS policy instead would expose all 22 user
 * columns (phone, email, login timestamps) to anonymous connections, because
 * RLS is row-level. This view is the narrow alternative: it carries only the
 * four display fields the marketplace actually publishes, and it is the only
 * user-facing way to reach a specialist's name. See
 * `drizzle/0107_users_public_listing_visibility.sql`.
 */
export const marketplaceSpecialistAccounts = pgView("karixo_marketplace_specialist_accounts", {
  userId: text("user_id").notNull(),
  firstName: varchar("first_name", { length: 100 }),
  lastName: varchar("last_name", { length: 100 }),
  avatarUrl: text("avatar_url"),
  /** Always true: the view's WHERE clause already requires it. Exposed so the
   *  routes keep branching on the same flag they always did. */
  isActive: boolean("is_active").notNull(),
}).existing();

// ─── OFFERS ─────────────────────────────────────────────────────────────────

export const offers = pgTable("offers", {
  id: text("id").primaryKey(),
  requestId: text("request_id")
    .notNull()
    .references(() => requests.id, { onDelete: "cascade" }),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  price: decimal("price", { precision: 15, scale: 2 }).notNull(),
  estimatedDays: integer("estimated_days"),
  description: text("description"),
  attachments: jsonb("attachments").$type<string[]>().notNull().default([]),
  status: offerStatusEnum("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  },
  (table) => [
    index("idx_offers_user_id").on(table.userId),
    // DB-level duplicate-offer prevention: one active (pending/accepted)
    // offer per specialist per request. Application-level checks remain,
    // but concurrent submissions cannot bypass this constraint.
    uniqueIndex("idx_offers_one_active_per_specialist")
      .on(table.requestId, table.specialistId)
      .where(sql`${table.status} in ('pending', 'accepted')`),
    index("idx_offers_request_id").on(table.requestId),
    index("idx_offers_specialist_id").on(table.specialistId),
  ]
);

// ─── CONVERSATIONS ──────────────────────────────────────────────────────────

export const conversations = pgTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id").references(() => requests.id, {
      onDelete: "set null",
    }),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    // The two participants, resolved from the request lifecycle:
    // customer = request owner (users.id), specialist = selected
    // specialist profile (specialist_profiles.id).
    customerId: text("customer_id").references(() => users.id),
    specialistId: text("specialist_id").references(() => specialistProfiles.id),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    participantIds: jsonb("participant_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastMessagePreview: text("last_message_preview"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // One conversation per request (unique request conversation).
    uniqueIndex("idx_conversations_request_id_unique").on(table.requestId),
    index("idx_conversations_customer_id").on(table.customerId),
    index("idx_conversations_specialist_id").on(table.specialistId),
  ]
);

// ─── MESSAGES ───────────────────────────────────────────────────────────────

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content"),
    messageType: varchar("message_type", { length: 50 }).notNull().default("text"),
    attachmentUrl: text("attachment_url"),
    attachmentType: varchar("attachment_type", { length: 50 }),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_messages_conversation_id").on(table.conversationId),
    index("idx_messages_sender_id").on(table.senderId),
    index("idx_messages_created_at").on(table.createdAt),
  ]
);

// ─── PAYMENTS ───────────────────────────────────────────────────────────────
// Payment records: one per request payment attempt. The payable amount is
// server-derived from the accepted offer at creation time and never accepted
// from the client. `gatewayRef` is the idempotency boundary — confirmation
// is guarded by a unique constraint so repeated/parallel confirms can never
// create duplicate financial effects.

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => requests.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
    commissionAmount: decimal("commission_amount", {
      precision: 15,
      scale: 2,
    }).notNull().default("0"),
    settlementAmount: decimal("settlement_amount", {
      precision: 15,
      scale: 2,
    }).notNull().default("0"),
    status: paymentStatusEnum("status").notNull().default("created"),
    gatewayRef: varchar("gateway_ref", { length: 255 }),
    gatewayUrl: text("gateway_url"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    amountMinor: integer("amount_minor"),
    idempotencyKey: varchar("idempotency_key", { length: 180 }),
    contractId: text("contract_id"),
    provider: varchar("provider", { length: 50 }),
    feePolicyVersion: integer("fee_policy_version"),
    customerFeeAmount: decimal("customer_fee_amount", { precision: 15, scale: 2 }).notNull().default("0"),
    specialistFeeAmount: decimal("specialist_fee_amount", { precision: 15, scale: 2 }).notNull().default("0"),
    platformFeeAmount: decimal("platform_fee_amount", { precision: 15, scale: 2 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_payments_request_id").on(table.requestId),
    index("idx_payments_user_id").on(table.userId),
    // Idempotency boundary: one gateway confirmation per payment. The unique
    // constraint makes repeated/parallel confirmations harmless at the DB
    // level (a second confirm cannot create a second financial effect).
    uniqueIndex("idx_payments_gateway_ref_unique").on(table.gatewayRef),
    uniqueIndex("idx_payments_idempotency_key_unique").on(table.idempotencyKey),
    index("idx_payments_contract_id").on(table.contractId),
  ]
);

// ─── TRANSACTIONS ───────────────────────────────────────────────────────────

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  requestId: text("request_id").references(() => requests.id),
  offerId: text("offer_id").references(() => offers.id),
  paymentId: text("payment_id"),
  amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
  commissionAmount: decimal("commission_amount", {
    precision: 15,
    scale: 2,
  }).notNull().default("0"),
  settlementAmount: decimal("settlement_amount", {
    precision: 15,
    scale: 2,
  }).notNull().default("0"),
  type: varchar("type", { length: 50 }).notNull(), // payment, settlement, refund, commission
  method: paymentMethodEnum("method").notNull().default("online_gateway"),
  status: paymentStatusEnum("status").notNull().default("created"),
  gatewayRef: varchar("gateway_ref", { length: 255 }),
  gatewayToken: varchar("gateway_token", { length: 500 }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  refundedAt: timestamp("refunded_at", { withTimezone: true }),
  description: text("description"),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_transactions_offer_id").on(table.offerId),
    index("idx_transactions_request_id").on(table.requestId),
    index("idx_transactions_user_id").on(table.userId),
  ]
);

// ─── ESCROW ─────────────────────────────────────────────────────────────────

export const escrows = pgTable(
  "escrows",
  {
  id: uuid("id").primaryKey().defaultRandom(),
  transactionId: uuid("transaction_id")
    .notNull()
    .unique()
    .references(() => transactions.id, { onDelete: "cascade" }),
  requestId: text("request_id")
    .notNull()
    .references(() => requests.id),
  clientId: text("client_id")
    .notNull()
    .references(() => clientProfiles.id),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id),
  amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
  commissionRate: decimal("commission_rate", {
    precision: 5,
    scale: 2,
  }).notNull(),
  commissionAmount: decimal("commission_amount", {
    precision: 15,
    scale: 2,
  }).notNull(),
  settlementAmount: decimal("settlement_amount", {
    precision: 15,
    scale: 2,
  }).notNull(),
  status: paymentStatusEnum("status").notNull().default("held_in_escrow"),
  releaseRequestedAt: timestamp("release_requested_at", { withTimezone: true }),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  },
  (table) => [
    index("idx_escrows_client_id").on(table.clientId),
    index("idx_escrows_request_id").on(table.requestId),
    index("idx_escrows_specialist_id").on(table.specialistId),
  ]
);

// ─── WALLETS (BALANCES) ─────────────────────────────────────────────────────
// Per-user balance ledger. `available_balance` is spendable; `locked_balance`
// is the sum held in escrow. Balances are only ever mutated server-side inside
// a DB transaction paired with a ledger row — never from the client.

export const wallets = pgTable("wallets", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  availableBalance: decimal("available_balance", {
    precision: 15,
    scale: 2,
  }).notNull().default("0"),
  lockedBalance: decimal("locked_balance", {
    precision: 15,
    scale: 2,
  }).notNull().default("0"),
  currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── REFUNDS ────────────────────────────────────────────────────────────────
// Real, database-backed refund requests (M14 hardening). Every refund is a
// persisted record with a server-driven lifecycle:
//   requested → under_review → approved → completed
//   requested → under_review → rejected
// The amount is derived server-side from the paid payment — never from the
// client. One active refund per request is enforced by a partial unique
// index (a rejected/completed refund frees the slot for a new request).

export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: text("request_id")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    paymentId: text("payment_id").references(() => payments.id, {
      onDelete: "set null",
    }),
    customerId: text("customer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
    reason: varchar("reason", { length: 200 }).notNull(),
    description: text("description"),
    status: refundStatusEnum("status").notNull().default("requested"),
    reviewedBy: text("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
    feeAdjustment: decimal("fee_adjustment", { precision: 15, scale: 2 }).notNull().default("0"),
    providerReference: varchar("provider_reference", { length: 255 }),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    amountMinor: integer("amount_minor"),
    isPartial: boolean("is_partial").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_refunds_payment_id").on(table.paymentId),
    index("idx_refunds_reviewed_by").on(table.reviewedBy),
    uniqueIndex("idx_refunds_one_active_per_request")
      .on(table.requestId)
      .where(sql`${table.status} in ('requested', 'under_review', 'approved', 'processing')`),
    index("idx_refunds_request_id").on(table.requestId),
    index("idx_refunds_customer_id").on(table.customerId),
    index("idx_refunds_status").on(table.status),
  ]
);

// ─── SETTLEMENTS ────────────────────────────────────────────────────────────

export const settlements = pgTable("settlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => transactions.id),
  amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
  status: settlementStatusEnum("status").notNull().default("pending"),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  bankInfo: jsonb("bank_info").$type<Record<string, any>>().default({}),
  identityPayoutSnapshot: jsonb("identity_payout_snapshot").$type<{profileVersion:number;accountCaseId:string;destinationVersion:number}>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  contractId: text("contract_id"),
  platformFeeAmount: decimal("platform_fee_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
  amountMinor: integer("amount_minor"),
  providerReference: varchar("provider_reference", { length: 255 }),
  approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
},
  (table) => [
    index("idx_settlements_specialist_id").on(table.specialistId),
    index("idx_settlements_transaction_id").on(table.transactionId),
    uniqueIndex("idx_settlements_transaction_id_unique").on(table.transactionId),
    index("idx_settlements_contract_id").on(table.contractId),
    index("idx_settlements_approved_by").on(table.approvedBy),
  ]
);

// ─── FEE POLICIES (IMMUTABLE VERSIONS) ─────────────────────────────────────
export const feePolicies = pgTable(
  "fee_policies",
  {
    id: text("id").primaryKey(),
    version: integer("version").notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    customerFeeType: varchar("customer_fee_type", { length: 20 }).notNull().default("percentage"),
    customerFeeValue: decimal("customer_fee_value", { precision: 15, scale: 2 }).notNull().default("0"),
    specialistFeeType: varchar("specialist_fee_type", { length: 20 }).notNull().default("percentage"),
    specialistFeeValue: decimal("specialist_fee_value", { precision: 15, scale: 2 }).notNull().default("10"),
    minFee: decimal("min_fee", { precision: 15, scale: 2 }).notNull().default("0"),
    maxFee: decimal("max_fee", { precision: 15, scale: 2 }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull().defaultNow(),
    effectiveUntil: timestamp("effective_until", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_fee_policies_version_unique").on(table.version, table.categoryId),
    index("idx_fee_policies_category_id").on(table.categoryId),
    index("idx_fee_policies_service_id").on(table.serviceId),
    index("idx_fee_policies_created_by").on(table.createdBy),
  ]
);

// ─── PAYMENT POLICIES ──────────────────────────────────────────────────────
export const paymentPolicies = pgTable(
  "payment_policies",
  {
    id: text("id").primaryKey(),
    version: integer("version").notNull().default(1),
    name: varchar("name", { length: 200 }).notNull(),
    paymentMode: paymentModeEnum("payment_mode").notNull().default("full"),
    contactUnlockRule: contactUnlockRuleEnum("contact_unlock_rule").notNull().default("on_payment"),
    milestoneEnabled: boolean("milestone_enabled").notNull().default(false),
    minPayment: decimal("min_payment", { precision: 15, scale: 2 }).notNull().default("50000"),
    refundPolicyVersion: integer("refund_policy_version").notNull().default(1),
    disputeWindowHours: integer("dispute_window_hours").notNull().default(72),
    reviewWindowHours: integer("review_window_hours").notNull().default(48),
    settlementPolicy: varchar("settlement_policy", { length: 40 }).notNull().default("after_acceptance"),
    feePolicyId: text("fee_policy_id").references(() => feePolicies.id, { onDelete: "set null" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    isDefault: boolean("is_default").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_payment_policies_fee_policy_id").on(table.feePolicyId),
    index("idx_payment_policies_category_id").on(table.categoryId),
    index("idx_payment_policies_service_id").on(table.serviceId),
  ]
);

// ─── SERVICE CONTRACTS (FINANCIAL SNAPSHOT) ────────────────────────────────
export const serviceContracts = pgTable(
  "service_contracts",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .unique()
      .references(() => requests.id, { onDelete: "cascade" }),
    offerId: text("offer_id").references(() => offers.id, { onDelete: "set null" }),
    customerUserId: text("customer_user_id")
      .notNull()
      .references(() => users.id),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id),
    totalAmount: decimal("total_amount", { precision: 15, scale: 2 }).notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    customerFee: decimal("customer_fee", { precision: 15, scale: 2 }).notNull().default("0"),
    specialistFee: decimal("specialist_fee", { precision: 15, scale: 2 }).notNull().default("0"),
    platformFee: decimal("platform_fee", { precision: 15, scale: 2 }).notNull().default("0"),
    customerPayable: decimal("customer_payable", { precision: 15, scale: 2 }).notNull(),
    specialistNet: decimal("specialist_net", { precision: 15, scale: 2 }).notNull(),
    feePolicyId: text("fee_policy_id"),
    feePolicyVersion: integer("fee_policy_version").notNull().default(1),
    paymentMode: paymentModeEnum("payment_mode").notNull().default("full"),
    contactUnlockRule: contactUnlockRuleEnum("contact_unlock_rule").notNull().default("on_payment"),
    refundPolicyVersion: integer("refund_policy_version").notNull().default(1),
    disputePolicyVersion: integer("dispute_policy_version").notNull().default(1),
    paymentTerms: jsonb("payment_terms").$type<Record<string, unknown>>().default({}),
    status: varchar("status", { length: 40 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_service_contracts_offer_id").on(table.offerId),
    index("idx_service_contracts_customer_user_id").on(table.customerUserId),
    index("idx_service_contracts_specialist_id").on(table.specialistId),
  ]
);

// ─── PAYMENT PLANS / MILESTONES ────────────────────────────────────────────
export const paymentPlans = pgTable(
  "payment_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: text("contract_id")
      .notNull()
      .references(() => serviceContracts.id, { onDelete: "cascade" }),
    mode: paymentModeEnum("mode").notNull().default("full"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_payment_plans_contract_id").on(table.contractId)]
);

export const paymentMilestones = pgTable(
  "payment_milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: text("contract_id")
      .notNull()
      .references(() => serviceContracts.id, { onDelete: "cascade" }),
    planId: uuid("plan_id").references(() => paymentPlans.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    status: varchar("status", { length: 40 }).notNull().default("pending"),
    paymentId: text("payment_id").references(() => payments.id, { onDelete: "set null" }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_payment_milestones_contract_seq_unique").on(table.contractId, table.sequence),
    index("idx_payment_milestones_plan_id").on(table.planId),
    index("idx_payment_milestones_payment_id").on(table.paymentId),
  ]
);

// ─── IMMUTABLE LEDGER ──────────────────────────────────────────────────────
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id").notNull(),
    contractId: text("contract_id"),
    requestId: text("request_id").references(() => requests.id, { onDelete: "set null" }),
    paymentId: text("payment_id"),
    refundId: uuid("refund_id"),
    settlementId: uuid("settlement_id"),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    entryType: varchar("entry_type", { length: 50 }).notNull(),
    amount: decimal("amount", { precision: 15, scale: 2 }).notNull(),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    direction: ledgerDirectionEnum("direction").notNull(),
    account: varchar("account", { length: 50 }).notNull(),
    reference: varchar("reference", { length: 255 }),
    providerReference: varchar("provider_reference", { length: 255 }),
    status: varchar("status", { length: 40 }).notNull().default("posted"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_ledger_entries_transaction_id").on(table.transactionId),
    index("idx_ledger_entries_contract_id").on(table.contractId),
    index("idx_ledger_entries_request_id").on(table.requestId),
    index("idx_ledger_entries_payment_id").on(table.paymentId),
    index("idx_ledger_entries_actor_id").on(table.actorId),
    index("idx_ledger_entries_entry_type").on(table.entryType),
    index("idx_ledger_entries_account").on(table.account),
    uniqueIndex("idx_ledger_settlement_transfer_unique").on(table.transactionId, table.account)
      .where(sql`${table.entryType} = 'settlement_completed'`),
  ]
);

export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentId: text("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 180 }),
    provider: varchar("provider", { length: 50 }).notNull().default("mock"),
    gatewayRef: varchar("gateway_ref", { length: 255 }),
    status: varchar("status", { length: 40 }).notNull().default("created"),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    errorCode: varchar("error_code", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_payment_attempts_payment_id").on(table.paymentId),
    uniqueIndex("idx_payment_attempts_idempotency_unique").on(table.idempotencyKey),
  ]
);

export const financialAdjustments = pgTable(
  "financial_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
    status: financialAdjustmentStatusEnum("status").notNull().default("pending_approval"),
    amountMinor: integer("amount_minor").notNull(),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    reason: text("reason").notNull(),
    ledgerEntryId: uuid("ledger_entry_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_financial_adjustments_user_id").on(table.userId),
    index("idx_financial_adjustments_requested_by").on(table.requestedBy),
    index("idx_financial_adjustments_approved_by").on(table.approvedBy),
  ]
);

export const reconciliationRecords = pgTable(
  "reconciliation_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: varchar("provider", { length: 50 }).notNull(),
    karixoRef: varchar("karixo_ref", { length: 255 }),
    providerRef: varchar("provider_ref", { length: 255 }),
    amountMinor: integer("amount_minor"),
    currency: varchar("currency", { length: 16 }).notNull().default("TOMAN"),
    matchStatus: varchar("match_status", { length: 40 }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_reconciliation_records_provider_ref").on(table.providerRef),
    index("idx_reconciliation_records_karixo_ref").on(table.karixoRef),
  ]
);

export const riskEvents = pgTable(
  "risk_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    entityType: varchar("entity_type", { length: 50 }).notNull(),
    entityId: text("entity_id"),
    riskLevel: varchar("risk_level", { length: 16 }).notNull(),
    factors: jsonb("factors").$type<string[]>().notNull().default([]),
    action: varchar("action", { length: 40 }).notNull().default("none"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_risk_events_user_id").on(table.userId),
    index("idx_risk_events_entity").on(table.entityType, table.entityId),
  ]
);

export const financialAuditLogs = pgTable(
  "financial_audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorRole: varchar("actor_role", { length: 40 }),
    action: varchar("action", { length: 200 }).notNull(),
    entityType: varchar("entity_type", { length: 50 }).notNull(),
    entityId: text("entity_id"),
    beforeState: jsonb("before_state"),
    afterState: jsonb("after_state"),
    amountMinor: integer("amount_minor"),
    currency: varchar("currency", { length: 16 }),
    reason: text("reason"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_financial_audit_logs_actor_id").on(table.actorId),
    index("idx_financial_audit_logs_entity").on(table.entityType, table.entityId),
  ]
);

// ─── SPECIALIST PORTFOLIO ───────────────────────────────────────────────────
// Professional portfolio items (images + description + category + date).
// Created by the specialist through the profile management API.

export const specialistPortfolio = pgTable(
  "specialist_portfolio",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    categoryId: text("category_id").references(() => categories.id),
    imageUrl: text("image_url"),
    projectDate: timestamp("project_date", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_specialist_portfolio_category_id").on(table.categoryId),
    index("idx_portfolio_specialist_id").on(table.specialistId),
  ]
);

// ─── SPECIALIST BANK CARDS ──────────────────────────────────────────────────
// Withdrawal destination cards. Only the masked PAN + a SHA-256 hash of the
// full PAN are stored (the raw PAN is never persisted, mirroring the session
// token-hash pattern). Cards are verified through the bank service (mock
// provider today; real bank lookup later) before they become withdrawal
// destinations.

export const specialistBankCards = pgTable(
  "specialist_bank_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    bankName: varchar("bank_name", { length: 100 }).notNull(),
    cardHolderName: varchar("card_holder_name", { length: 150 }).notNull(),
    maskedPan: varchar("masked_pan", { length: 20 }).notNull(),
    panHash: varchar("pan_hash", { length: 64 }).notNull(),
    iban: varchar("iban", { length: 34 }).notNull(),
    verificationStatus: verificationStatusEnum("verification_status")
      .notNull()
      .default("pending"),
    destinationRevision: integer("destination_revision").notNull().default(1),
    isDefault: boolean("is_default").notNull().default(false),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_bank_cards_specialist_pan_unique").on(
      table.specialistId,
      table.panHash
    ),
    index("idx_bank_cards_specialist_id").on(table.specialistId),
  ]
);

// ─── FAVORITES (stability pass) ────────────────────────────────────────────
// Database-backed specialist favorites. Replaces the former in-memory mock
// store: persisted across restarts, ownership-scoped to the session user,
// and unique per (user, specialist).

export const favorites = pgTable(
  "favorites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_favorites_specialist_id").on(table.specialistId),
    uniqueIndex("idx_favorites_user_specialist_unique").on(
      table.userId,
      table.specialistId
    ),
    index("idx_favorites_user_id").on(table.userId),
  ]
);

// ─── CUSTOMER PAYMENT METHODS (M14.1) ──────────────────────────────────────
// Database-backed saved cards for customers. Only the masked PAN + a
// SHA-256 hash are stored — the raw PAN is never persisted (same pattern as
// specialist bank cards / session tokens). Verification is checksum-based
// (Luhn) until a real payment gateway is connected.

export const paymentMethods = pgTable(
  "payment_methods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bankName: varchar("bank_name", { length: 100 }).notNull(),
    cardHolderName: varchar("card_holder_name", { length: 150 }).notNull(),
    maskedPan: varchar("masked_pan", { length: 20 }).notNull(),
    panHash: varchar("pan_hash", { length: 64 }).notNull(),
    verificationStatus: verificationStatusEnum("verification_status")
      .notNull()
      .default("approved"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_payment_methods_user_pan_unique").on(
      table.userId,
      table.panHash
    ),
    index("idx_payment_methods_user_id").on(table.userId),
  ]
);

// ─── USER BLOCKS (CHAT SAFETY) ──────────────────────────────────────────────
// One-directional block: blockerId can no longer receive messages from
// blockedId (and vice versa, the block applies to the pair). Chat send is
// rejected while a block exists in either direction.

export const userBlocks = pgTable(
  "user_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    blockerId: text("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(
      () => conversations.id,
      { onDelete: "cascade" }
    ),
    reason: varchar("reason", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_user_blocks_conversation_id").on(table.conversationId),
    uniqueIndex("idx_user_blocks_pair_unique").on(
      table.blockerId,
      table.blockedId
    ),
    index("idx_user_blocks_blocked_id").on(table.blockedId),
  ]
);

// ─── REVIEWS ────────────────────────────────────────────────────────────────

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: text("request_id")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => users.id),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id),
    rating: integer("rating").notNull(), // 1-5
    comment: text("comment"),
    bookingId: text("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    isVerified: boolean("is_verified").notNull().default(false),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    transactionId: uuid("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    isReported: boolean("is_reported").notNull().default(false),
    reportReason: text("report_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_reviews_reviewer_id").on(table.reviewerId),
    index("idx_reviews_specialist_id").on(table.specialistId),
    index("idx_reviews_transaction_id").on(table.transactionId),
    uniqueIndex("idx_review_request_specialist_unique").on(
      table.requestId,
      table.specialistId
    ),
  ]
);

// ─── VERIFICATION DOCUMENTS ─────────────────────────────────────────────────

export const verificationDocuments = pgTable("verification_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  documentType: varchar("document_type", { length: 50 }).notNull(), // national_card, license, certificate, selfie, business, portfolio, etc
  fileUrl: text("file_url").notNull(),
  status: verificationStatusEnum("status").notNull().default("pending"),
  reviewedBy: text("reviewed_by").references(() => users.id),
  reviewNote: text("review_note"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  rejectionReason: text("rejection_reason"),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_verification_documents_reviewed_by").on(table.reviewedBy),
    index("idx_verification_documents_specialist_id").on(table.specialistId),
  ]
);

// ─── TICKETS ────────────────────────────────────────────────────────────────

export const tickets = pgTable("tickets", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  assignedTo: text("assigned_to").references(() => users.id),
  subject: varchar("subject", { length: 500 }).notNull(),
  description: text("description"),
  status: ticketStatusEnum("status").notNull().default("open"),
  priority: varchar("priority", { length: 20 }).notNull().default("normal"), // low, normal, high, urgent
  category: varchar("category", { length: 50 }), // see src/core/tickets/taxonomy.ts
  /** Team that owns the ticket (support | finance | moderation | admin). */
  team: varchar("team", { length: 20 }).notNull().default("support"),
  relatedRequestId: text("related_request_id").references(() => requests.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // ── Assignment & SLA ledger ────────────────────────────────────────────
  /** When the current owner was assigned (round-robin tie-break). */
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  /** First staff reply — stops the first-response SLA clock. */
  firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  /** Any message (customer or staff, public or internal) touched the thread. */
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  lastCustomerMessageAt: timestamp("last_customer_message_at", { withTimezone: true }),
  lastStaffMessageAt: timestamp("last_staff_message_at", { withTimezone: true }),
  /** First-response deadline derived from the priority at creation. */
  slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
},
  (table) => [
    index("idx_tickets_assigned_to").on(table.assignedTo),
    index("idx_tickets_related_request_id").on(table.relatedRequestId),
    index("idx_tickets_user_id").on(table.userId),
    index("idx_tickets_status_updated").on(table.status, table.updatedAt),
    index("idx_tickets_assignee_status").on(table.assignedTo, table.status),
    index("idx_tickets_team_status").on(table.team, table.status),
  ]
);

// ─── TICKET MESSAGES ────────────────────────────────────────────────────────

export const ticketMessages = pgTable("ticket_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: uuid("ticket_id")
    .notNull()
    .references(() => tickets.id, { onDelete: "cascade" }),
  senderId: text("sender_id")
    .notNull()
    .references(() => users.id),
  content: text("content").notNull(),
  attachments: jsonb("attachments").$type<string[]>().notNull().default([]),
  /** Internal note: visible to staff only, never rendered to the customer. */
  isInternal: boolean("is_internal").notNull().default(false),
  /** Author role captured at write time (customer vs staff). */
  authorRole: varchar("author_role", { length: 20 }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_ticket_messages_sender_id").on(table.senderId),
    index("idx_ticket_messages_ticket_id").on(table.ticketId),
    index("idx_ticket_messages_ticket_created").on(table.ticketId, table.createdAt),
  ]
);

// ─── TICKET EVENTS (PER-TICKET HISTORY LEDGER) ──────────────────────────────
// One append-only row per meaningful change: created, assigned, claimed,
// released, status/priority/category/team change, reply, internal note,
// SLA breach, re-open.
//
// `visibility` is decided at WRITE time, never at read time:
//   public → the ticket owner may read it (created, status, reply, resolved…)
//   staff  → internal only (reassignment, internal note, SLA sweep)
// That is the single privacy decision for the whole feature, so a customer can
// never infer an internal note or an agent's identity from the history.

export const ticketEvents = pgTable("ticket_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: uuid("ticket_id")
    .notNull()
    .references(() => tickets.id, { onDelete: "cascade" }),
  /** NULL for system events (SLA sweep, backfill). */
  actorId: text("actor_id").references(() => users.id),
  actorRole: varchar("actor_role", { length: 20 }),
  /** created | assigned | claimed | released | status | priority | category |
   *  team | reply | internal_note | sla_breached | reopened */
  type: varchar("type", { length: 40 }).notNull(),
  fromValue: text("from_value"),
  toValue: text("to_value"),
  note: text("note"),
  /** public → visible to the ticket owner; staff → internal only. */
  visibility: varchar("visibility", { length: 10 }).notNull().default("staff"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
},
  (table) => [
    index("idx_ticket_events_ticket_created").on(table.ticketId, table.createdAt),
    index("idx_ticket_events_actor_created").on(table.actorId, table.createdAt),
    index("idx_ticket_events_type_created").on(table.type, table.createdAt),
  ]
);

// ─── DISPUTES ───────────────────────────────────────────────────────────────

export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: text("request_id")
    .notNull()
    .references(() => requests.id),
  transactionId: uuid("transaction_id").references(() => transactions.id),
  filedById: text("filed_by_id")
    .notNull()
    .references(() => users.id),
  filedByRole: varchar("filed_by_role", { length: 20 }).notNull(), // client, specialist
  reason: varchar("reason", { length: 200 }).notNull(),
  description: text("description"),
  evidence: jsonb("evidence").$type<string[]>().notNull().default([]),
  status: disputeStatusEnum("status").notNull().default("opened"),
  decision: text("decision"),
  decidedBy: text("decided_by").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  resolution: varchar("resolution", { length: 50 }), // release_payment, refund_client, penalize_specialist, close
  faultType: disputeFaultEnum("fault_type"),
  trustImpactCustomer: integer("trust_impact_customer").notNull().default(0),
  trustImpactSpecialist: integer("trust_impact_specialist").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_disputes_decided_by").on(table.decidedBy),
    index("idx_disputes_filed_by_id").on(table.filedById),
    index("idx_disputes_request_id").on(table.requestId),
    index("idx_disputes_transaction_id").on(table.transactionId),
    // At most one OPEN arbitration case per request (closed cases don't count
    // so a request can be re-filed later). Backs the escrow DISPUTE_HOLD path.
    uniqueIndex("uq_disputes_one_open_per_request")
      .on(table.requestId)
      .where(sql`${table.status} <> 'closed'`),
  ]
);

// ─── NOTIFICATIONS ──────────────────────────────────────────────────────────

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: notificationTypeEnum("type").notNull().default("info"),
    title: varchar("title", { length: 500 }).notNull(),
    body: text("body"),
    link: text("link"),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_notifications_user_id").on(table.userId),
    index("idx_notifications_created_at").on(table.createdAt),
    index("idx_notifications_is_read").on(table.isRead),
  ]
);

// ─── USER ACTIVITY LOGS ────────────────────────────────────────────────────
// Append-only audit trail of important user actions (foundation for activity
// feeds and admin audit). Written by the activity service on key events.

export const userActivityLogs = pgTable(
  "user_activity_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Nullable since 0105: anonymous pre-session events (failed-login markers)
    // carry no resolved account. The 'unknown' sentinel could never satisfy
    // the FK to users.id anyway, so those rows were always lost.
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" }),
    action: varchar("action", { length: 200 }).notNull(),
    entityType: varchar("entity_type", { length: 50 }).notNull(),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_activity_user_id").on(table.userId),
    index("idx_activity_created_at").on(table.createdAt),
    index("idx_activity_entity").on(table.entityType, table.entityId),
  ]
);

// ─── SCHEDULED RUNS AUDIT (P2) ─────────────────────────────────────────────
// One row per maintenance-job execution (auto-release, OTP cleanup, request
// expiry, retention cleanup), written by src/services/maintenance/
// scheduler-run.ts. System-level observability only — no FKs, never user
// input, never financial data. Indexed by (job_name, started_at) so the
// admin audit view can page through per-job history.

export const scheduledRuns = pgTable(
  "scheduled_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobName: varchar("job_name", { length: 64 }).notNull(),
    trigger: varchar("trigger", { length: 16 }).notNull().default("scheduled"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    success: boolean("success").notNull().default(true),
    processedCount: integer("processed_count").notNull().default(0),
    errorMessage: text("error_message"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  },
  (table) => [
    index("idx_scheduled_runs_job_started").on(table.jobName, table.startedAt),
    index("idx_scheduled_runs_started").on(table.startedAt),
  ]
);

// ─── AUTH SESSIONS ─────────────────────────────────────────────────────────
// Server-side session store. Only a SHA-256 hash of the session token is
// persisted — raw tokens are never stored. Sessions have an expiry, support
// revocation (logout / forced logout), rotation and last-used tracking.

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ipAddress: varchar("ip_address", { length: 50 }),
    userAgent: text("user_agent"),
  },
  (table) => [
    uniqueIndex("idx_sessions_token_hash_unique").on(table.tokenHash),
    index("idx_sessions_user_id").on(table.userId),
    index("idx_sessions_expires_at").on(table.expiresAt),
  ]
);

// ─── SYSTEM SETTINGS ────────────────────────────────────────────────────────

export const systemSettings = pgTable("system_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 100 }).notNull().unique(),
  value: jsonb("value").notNull(),
  description: text("description"),
  category: varchar("category", { length: 50 }).notNull().default("general"),
  // general, business, financial, content, verification
  updatedBy: text("updated_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_system_settings_updated_by").on(table.updatedBy),
  ]
);

// ─── FEATURE FLAGS ──────────────────────────────────────────────────────────

export const featureFlags = pgTable("feature_flags", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 100 }).notNull().unique(),
  enabled: boolean("enabled").notNull().default(false),
  description: text("description"),
  rolloutPercent: integer("rollout_percent").notNull().default(100),
  targetRoles: jsonb("target_roles").$type<string[]>().default([]),
  updatedBy: text("updated_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_feature_flags_updated_by").on(table.updatedBy),
  ]
);

// ─── AUDIT LOGS ─────────────────────────────────────────────────────────────

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 200 }).notNull(),
  entityType: varchar("entity_type", { length: 50 }).notNull(),
  entityId: uuid("entity_id"),
  oldValue: jsonb("old_value"),
  newValue: jsonb("new_value"),
  ipAddress: varchar("ip_address", { length: 50 }),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_audit_logs_user_id").on(table.userId),
  ]
);


// ─── BOOKING SYSTEM — SMART RESERVATION INFRASTRUCTURE ─────────────────────
// Optional appointment system, fully integrated with existing marketplace.
// No existing table is altered, only new tables are added.

export const bookingSettings = pgTable("booking_settings", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .unique()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  isBookingEnabled: boolean("is_booking_enabled").notNull().default(false),
  workingDays: jsonb("working_days").$type<string[]>().notNull().default(["saturday","sunday","monday","tuesday","wednesday"]),
  startTime: varchar("start_time", { length: 5 }).notNull().default("09:00"),
  endTime: varchar("end_time", { length: 5 }).notNull().default("18:00"),
  slotDurationMinutes: integer("slot_duration_minutes").notNull().default(60),
  breakDurationMinutes: integer("break_duration_minutes").notNull().default(0),
  bufferMinutes: integer("buffer_minutes").notNull().default(15),
  dailyCapacity: integer("daily_capacity").notNull().default(8),
  minAdvanceHours: integer("min_advance_hours").notNull().default(12),
  maxAdvanceDays: integer("max_advance_days").notNull().default(30),
  // IANA timezone name for the specialist's local zone (P8). Existing rows
  // default to Asia/Tehran — booking_date/start_time are calendar values in
  // the specialist's local time by convention.
  timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Tehran"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_booking_settings_specialist_id").on(table.specialistId),
]);

export const availabilityRules = pgTable("availability_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  dayOfWeek: dayOfWeekEnum("day_of_week").notNull(),
  startTime: varchar("start_time", { length: 5 }).notNull(),
  endTime: varchar("end_time", { length: 5 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_availability_rules_specialist_id").on(table.specialistId),
  uniqueIndex("idx_availability_rules_specialist_day_unique").on(table.specialistId, table.dayOfWeek),
]);

export const availabilityExceptions = pgTable("availability_exceptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  exceptionDate: date("exception_date").notNull(),
  isClosed: boolean("is_closed").notNull().default(true),
  customStart: varchar("custom_start", { length: 5 }),
  customEnd: varchar("custom_end", { length: 5 }),
  reason: varchar("reason", { length: 200 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_availability_exceptions_specialist_id").on(table.specialistId),
  uniqueIndex("idx_availability_exceptions_specialist_date_unique").on(table.specialistId, table.exceptionDate),
]);

// ─── SLOT RESERVATIONS (P8) ────────────────────────────────────────────────
// Temporary slot leases (Cal.diy pattern): a client holds a slot while
// filling the booking form. ADVISORY only — the authoritative double-booking
// guard is the bookings unique index (idx_bookings_no_double_booking). A
// lease expires (purged by the scheduled cleanup job or filtered at slot
// generation); expiry NEVER cancels a booking or payment. The partial unique
// index (status='active') makes concurrent lease attempts on the same slot
// resolve to exactly one winner.

export const slotReservations = pgTable(
  "slot_reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    specialistId: text("specialist_id")
      .notNull()
      .references(() => specialistProfiles.id, { onDelete: "cascade" }),
    bookingDate: date("booking_date").notNull(),
    startTime: varchar("start_time", { length: 5 }).notNull(),
    reservedBy: text("reserved_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_slot_reservations_active_unique")
      .on(table.specialistId, table.bookingDate, table.startTime)
      .where(sql`${table.status} = 'active'`),
    index("idx_slot_reservations_expires").on(table.expiresAt),
    index("idx_slot_reservations_reserved_by").on(table.reservedBy),
    index("idx_slot_reservations_specialist_id").on(table.specialistId),
  ]
);

export const serviceBookingConfigs = pgTable("service_booking_configs", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  serviceId: text("service_id")
    .notNull()
    .references(() => services.id, { onDelete: "cascade" }),
  bookingType: bookingTypeEnum("booking_type").notNull().default("no_booking"),
  // ── Phase 4 & 5 ───────────────────────────────────────────────────────
  serviceCategory: bookingServiceCategoryEnum("service_category").notNull().default("appointment"),
  bookingMode: bookingModeEnum("booking_mode").notNull().default("direct_booking"),
  // ── Deposit System (Phase 2) ───────────────────────────────────────
  isDepositRequired: boolean("is_deposit_required").notNull().default(false),
  depositPercentage: integer("deposit_percentage").notNull().default(0),
  depositAmount: decimal("deposit_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  durationMinutes: integer("duration_minutes"),
  priceOverride: decimal("price_override", { precision: 15, scale: 2 }),
  isActive: boolean("is_active").notNull().default(true),
  // ── Service delivery capabilities (how THIS service is delivered) ────
  // Empty deliveryModes = not configured yet (existing specialists stay listed).
  deliveryModes: jsonb("delivery_modes").$type<string[]>().notNull().default([]),
  requiresVisit: boolean("requires_visit").notNull().default(false),
  requiresScheduling: boolean("requires_scheduling").notNull().default(false),
  acceptsUrgent: boolean("accepts_urgent").notNull().default(false),
  serviceAreaCityIds: jsonb("service_area_city_ids").$type<string[]>().notNull().default([]),
  serviceRadiusKm: integer("service_radius_km"),
  allowsOutsideArea: boolean("allows_outside_area").notNull().default(false),
  customerPrerequisites: text("customer_prerequisites"),
  // Preference only — contract payment mode stays on PaymentPolicy.
  acceptsMilestoneWork: boolean("accepts_milestone_work").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
    index("idx_service_booking_configs_service_id").on(table.serviceId),
  uniqueIndex("idx_service_booking_configs_specialist_service_unique").on(table.specialistId, table.serviceId),
  index("idx_service_booking_configs_specialist_id").on(table.specialistId),
]);

export const bookings = pgTable("bookings", {
  id: text("id").primaryKey(), // bk_xxx
  specialistId: text("specialist_id")
    .notNull()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  clientId: text("client_id")
    .notNull()
    .references(() => clientProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  serviceId: text("service_id")
    .notNull()
    .references(() => services.id),
  requestId: text("request_id").references(() => requests.id, { onDelete: "set null" }),
  offerId: text("offer_id").references(() => offers.id, { onDelete: "set null" }),
  transactionId: uuid("transaction_id").references(() => transactions.id, { onDelete: "set null" }),
  bookingDate: date("booking_date").notNull(),
  startTime: varchar("start_time", { length: 5 }).notNull(),
  endTime: varchar("end_time", { length: 5 }).notNull(),
  status: bookingStatusEnum("status").notNull().default("pending"),
  bookingType: bookingTypeEnum("booking_type").notNull().default("direct"),
  price: decimal("price", { precision: 15, scale: 2 }).notNull(),
  commissionAmount: decimal("commission_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  settlementAmount: decimal("settlement_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  cancellationReason: text("cancellation_reason"),
  clientNotes: text("client_notes"),
  specialistNotes: text("specialist_notes"),
  paymentId: text("payment_id").references(() => payments.id, { onDelete: "set null" }),
  escrowId: uuid("escrow_id").references(() => escrows.id, { onDelete: "set null" }),
  isPaid: boolean("is_paid").notNull().default(false),
  // ── Secure Escrow & Trust ─────────────────────────────────────────────
  confirmationDeadline: timestamp("confirmation_deadline", { withTimezone: true }),
  autoReleaseAt: timestamp("auto_release_at", { withTimezone: true }),
  customerConfirmedAt: timestamp("customer_confirmed_at", { withTimezone: true }),
  // ── Proof of Service ──────────────────────────────────────────────────
  checkInAt: timestamp("check_in_at", { withTimezone: true }),
  checkInLocation: jsonb("check_in_location").$type<{ lat: number; lng: number; address?: string } | null>(),
  qrCode: varchar("qr_code", { length: 100 }),
  // ── Booking Types (Phase 4 & 5) ───────────────────────────────────────
  serviceCategory: bookingServiceCategoryEnum("service_category").notNull().default("appointment"),
  bookingMode: bookingModeEnum("booking_mode").notNull().default("direct_booking"),
  // ── Deposit System (Phase 2 Trust & Safety) ───────────────────────────
  depositAmount: decimal("deposit_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  depositPaid: boolean("deposit_paid").notNull().default(false),
  depositPaidAt: timestamp("deposit_paid_at", { withTimezone: true }),
  remainingAmount: decimal("remaining_amount", { precision: 15, scale: 2 }).notNull().default("0"),
  isDepositRequired: boolean("is_deposit_required").notNull().default(false),
  // ── Risk Engine (Phase 5) ─────────────────────────────────────────────
  riskLevel: varchar("risk_level", { length: 10 }).notNull().default("LOW"),
  riskScore: integer("risk_score").notNull().default(0),
  riskReasons: jsonb("risk_reasons").$type<string[]>().notNull().default([]),
  // ── Original timestamps ───────────────────────────────────────────────
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
    index("idx_bookings_escrow_id").on(table.escrowId),
    index("idx_bookings_offer_id").on(table.offerId),
    index("idx_bookings_payment_id").on(table.paymentId),
    index("idx_bookings_request_id").on(table.requestId),
    index("idx_bookings_transaction_id").on(table.transactionId),
  index("idx_bookings_specialist_id").on(table.specialistId),
  index("idx_bookings_client_id").on(table.clientId),
  index("idx_bookings_user_id").on(table.userId),
  index("idx_bookings_service_id").on(table.serviceId),
  index("idx_bookings_date").on(table.bookingDate),
  index("idx_bookings_status").on(table.status),
  // Prevent double booking at DB level: one active booking per specialist per date+startTime
  uniqueIndex("idx_bookings_no_double_booking")
    .on(table.specialistId, table.bookingDate, table.startTime)
    .where(sql`${table.status} NOT IN ('cancelled','rejected','expired')`),
]);

export const bookingEvents = pgTable("booking_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: text("booking_id")
    .notNull()
    .references(() => bookings.id, { onDelete: "cascade" }),
  actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorRole: varchar("actor_role", { length: 20 }),
  fromStatus: bookingStatusEnum("from_status"),
  toStatus: bookingStatusEnum("to_status").notNull(),
  action: varchar("action", { length: 50 }).notNull(),
  description: text("description"),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
    index("idx_booking_events_actor_id").on(table.actorId),
  index("idx_booking_events_booking_id").on(table.bookingId),
  index("idx_booking_events_created_at").on(table.createdAt),
]);

export const cancellationPolicies = pgTable("cancellation_policies", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id").references(() => specialistProfiles.id, { onDelete: "cascade" }),
  hoursBefore: integer("hours_before").notNull(),
  feePercentage: decimal("fee_percentage", { precision: 5, scale: 2 }).notNull().default("0"),
  description: varchar("description", { length: 200 }),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
},
  (table) => [
    index("idx_cancellation_policies_specialist_id").on(table.specialistId),
  ]
);

export const specialistBookingStats = pgTable("specialist_booking_stats", {
  id: text("id").primaryKey(), // same as specialistId
  specialistId: text("specialist_id")
    .notNull()
    .unique()
    .references(() => specialistProfiles.id, { onDelete: "cascade" }),
  totalBookings: integer("total_bookings").notNull().default(0),
  completedBookings: integer("completed_bookings").notNull().default(0),
  cancelledBySpecialist: integer("cancelled_by_specialist").notNull().default(0),
  cancelledByClient: integer("cancelled_by_client").notNull().default(0),
  noShowCount: integer("no_show_count").notNull().default(0),
  delayedStartCount: integer("delayed_start_count").notNull().default(0),
  avgResponseMinutes: integer("avg_response_minutes").notNull().default(0),
  avgRating: decimal("avg_rating", { precision: 3, scale: 2 }).notNull().default("0"),
  totalReviews: integer("total_reviews").notNull().default(0),
  bookingReliabilityScore: integer("booking_reliability_score").notNull().default(100),
  trustLevel: varchar("trust_level", { length: 20 }).notNull().default("normal"),
  customerCancellationScore: integer("customer_cancellation_score").notNull().default(0),
  activeBookingsCount: integer("active_bookings_count").notNull().default(0),
  lastBookingAt: timestamp("last_booking_at", { withTimezone: true }),
  disputeCount: integer("dispute_count").notNull().default(0),
  lastNoShowAt: timestamp("last_no_show_at", { withTimezone: true }),
  isBookingLimited: boolean("is_booking_limited").notNull().default(false),
  isBookingDisabled: boolean("is_booking_disabled").notNull().default(false),
  limitedReason: varchar("limited_reason", { length: 200 }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});



// ─── CUSTOMER BOOKING STATS — Phase 4 Customer Reliability ─────────────────
export const customerBookingStats = pgTable("customer_booking_stats", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().unique().references(() => clientProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  totalBookings: integer("total_bookings").notNull().default(0),
  completedBookings: integer("completed_bookings").notNull().default(0),
  cancelledByCustomer: integer("cancelled_by_customer").notNull().default(0),
  noShowCount: integer("no_show_count").notNull().default(0),
  fakeBookingsCount: integer("fake_bookings_count").notNull().default(0),
  totalSpent: decimal("total_spent", { precision: 15, scale: 2 }).notNull().default("0"),
  avgRating: decimal("avg_rating", { precision: 3, scale: 2 }).notNull().default("0"),
  reliabilityScore: integer("reliability_score").notNull().default(100),
  trustLevel: varchar("trust_level", { length: 20 }).notNull().default("normal"),
  activeBookingsCount: integer("active_bookings_count").notNull().default(0),
  isLimited: boolean("is_limited").notNull().default(false),
  isBlocked: boolean("is_blocked").notNull().default(false),
  limitedReason: varchar("limited_reason", { length: 200 }),
  lastBookingAt: timestamp("last_booking_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_customer_booking_stats_client_id").on(table.clientId),
  index("idx_customer_booking_stats_user_id").on(table.userId),
]);

// ─── CHAT SECURITY LOGS — Phase 3 Anti Circumvention ───────────────────────
export const chatSecurityLogs = pgTable("chat_security_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  bookingId: text("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  requestId: text("request_id").references(() => requests.id, { onDelete: "set null" }),
  senderId: text("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messageContent: text("message_content").notNull(),
  detectedType: varchar("detected_type", { length: 50 }).notNull(),
  detectedValue: varchar("detected_value", { length: 500 }),
  riskLevel: varchar("risk_level", { length: 10 }).notNull().default("MEDIUM"),
  actionTaken: varchar("action_taken", { length: 20 }).notNull().default("flag"),
  isBeforeContract: boolean("is_before_contract").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_chat_security_logs_conversation_id").on(table.conversationId),
  index("idx_chat_security_logs_sender_id").on(table.senderId),
  index("idx_chat_security_logs_detected_type").on(table.detectedType),
]);

// ─── BOOKING RISK ASSESSMENTS — Phase 5 Risk Engine ────────────────────────
export const bookingRiskAssessments = pgTable("booking_risk_assessments", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: text("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  specialistId: text("specialist_id").notNull().references(() => specialistProfiles.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => clientProfiles.id, { onDelete: "cascade" }),
  customerRiskScore: integer("customer_risk_score").notNull(),
  specialistRiskScore: integer("specialist_risk_score").notNull(),
  overallRiskLevel: varchar("overall_risk_level", { length: 10 }).notNull(),
  customerReasons: jsonb("customer_reasons").$type<string[]>().notNull().default([]),
  specialistReasons: jsonb("specialist_reasons").$type<string[]>().notNull().default([]),
  actionTaken: varchar("action_taken", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_booking_risk_assessments_booking_id").on(table.bookingId),
]);

// ─── SPECIALIST TRUST BADGES — Phase 6 Badge Integration ────────────────────
export const specialistTrustBadges = pgTable("specialist_trust_badges", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id").notNull().references(() => specialistProfiles.id, { onDelete: "cascade" }),
  badgeType: varchar("badge_type", { length: 50 }).notNull(),
  badgeLabel: varchar("badge_label", { length: 100 }).notNull(),
  badgeLabelFa: varchar("badge_label_fa", { length: 100 }).notNull(),
  isEarned: boolean("is_earned").notNull().default(false),
  earnedAt: timestamp("earned_at", { withTimezone: true }),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // Name matches the UNIQUE constraint created by migration 0017 exactly.
  // Postgres backs a UNIQUE constraint with an index of the same name, so an
  // `idx_`-prefixed declaration here described an index that does not exist —
  // drizzle would have emitted a CREATE for it and a DROP for the real one.
  uniqueIndex("specialist_trust_badges_specialist_id_badge_type_unique").on(table.specialistId, table.badgeType),
  index("idx_specialist_trust_badges_specialist_id").on(table.specialistId),
]);



// ─── VERIFICATION EVENTS — Audit log for verification status changes ───────
export const verificationEvents = pgTable("verification_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id").notNull().references(() => specialistProfiles.id, { onDelete: "cascade" }),
  actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorRole: varchar("actor_role", { length: 20 }),
  fromStatus: verificationStatusEnum("from_status"),
  toStatus: verificationStatusEnum("to_status").notNull(),
  fromLevel: verificationLevelEnum("from_level"),
  toLevel: verificationLevelEnum("to_level"),
  reason: text("reason"),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
    index("idx_verification_events_actor_id").on(table.actorId),
  index("idx_verification_events_specialist_id").on(table.specialistId),
  index("idx_verification_events_created_at").on(table.createdAt),
]);

// ─── REPUTATION EVENTS — Immutable timeline ─────────────────────────────────
export const reputationEvents = pgTable("reputation_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  specialistId: text("specialist_id").notNull().references(() => specialistProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  eventType: varchar("event_type", { length: 50 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  titleFa: varchar("title_fa", { length: 200 }).notNull(),
  description: text("description"),
  descriptionFa: text("description_fa"),
  relatedId: text("related_id"),
  relatedType: varchar("related_type", { length: 50 }),
  isPublic: boolean("is_public").notNull().default(true),
  metadata: jsonb("metadata").$type<Record<string, any>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_reputation_events_specialist_id").on(table.specialistId),
  index("idx_reputation_events_created_at").on(table.createdAt),
  index("idx_reputation_events_event_type").on(table.eventType),
]);

// ─── APPEALS — Trust Appeal System ─────────────────────────────────────────
export const appeals = pgTable("appeals", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  specialistId: text("specialist_id").references(() => specialistProfiles.id, { onDelete: "set null" }),
  clientId: text("client_id").references(() => clientProfiles.id, { onDelete: "set null" }),
  relatedId: text("related_id").notNull(),
  relatedType: varchar("related_type", { length: 50 }).notNull(),
  reason: text("reason").notNull(),
  evidence: jsonb("evidence").$type<string[]>().notNull().default([]),
  status: appealStatusEnum("status").notNull().default("PENDING"),
  reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  resolution: text("resolution"),
  resolutionReason: text("resolution_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
    index("idx_appeals_reviewed_by").on(table.reviewedBy),
  index("idx_appeals_user_id").on(table.userId),
  index("idx_appeals_status").on(table.status),
  index("idx_appeals_related_id").on(table.relatedId),
]);


// ─── REPORTS — User Safety ──────────────────────────────────────────────────
// Users can report other users, messages, reviews, or offers for moderation.
// Reports are reviewed by staff (moderator/support_agent/admin).

export const reportStatusEnum = pgEnum("report_status", [
  "pending",
  "under_review",
  "resolved",
  "dismissed",
]);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // What is being reported
    entityType: varchar("entity_type", { length: 50 }).notNull(),
    // user, message, review, offer
    entityId: text("entity_id").notNull(),
    // The reported user (if reporting a user directly, or derived from entity)
    reportedUserId: text("reported_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    category: varchar("category", { length: 50 }).notNull(),
    // fraud, inappropriate_content, impersonation, spam, violation, other
    description: text("description"),
    evidence: jsonb("evidence").$type<string[]>().notNull().default([]),
    status: reportStatusEnum("status").notNull().default("pending"),
    reviewedBy: text("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_reports_reporter_id").on(table.reporterId),
    index("idx_reports_entity").on(table.entityType, table.entityId),
    index("idx_reports_reported_user_id").on(table.reportedUserId),
    index("idx_reports_reviewed_by").on(table.reviewedBy),
    index("idx_reports_status").on(table.status),
    // Prevent duplicate reports: one report per user per entity
    uniqueIndex("idx_reports_unique_per_user_entity").on(
      table.reporterId,
      table.entityType,
      table.entityId
    ),
  ]
);

// ─── ACCOUNT DELETION REQUESTS ─────────────────────────────────────────────
// Users can request account deletion. Soft-delete with audit trail.

export const accountDeletionStatusEnum = pgEnum("account_deletion_status", [
  "requested",
  "processing",
  "completed",
  "cancelled",
]);

export const accountDeletions = pgTable(
  "account_deletions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason"),
    status: accountDeletionStatusEnum("status")
      .notNull()
      .default("requested"),
    processedBy: text("processed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_account_deletions_user_id").on(table.userId),
    index("idx_account_deletions_status").on(table.status),
    index("idx_account_deletions_processed_by").on(table.processedBy),
  ]
);

// ─── STORED FILES (private-object catalog) ────────────────────────────────
export const storedFiles = pgTable(
  "stored_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bucket: varchar("bucket", { length: 40 }).notNull(),
    objectKey: text("object_key").notNull(),
    folder: varchar("folder", { length: 40 }).notNull(),
    contentType: varchar("content_type", { length: 100 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    visibility: varchar("visibility", { length: 20 }).notNull().default("private"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_stored_files_object_key_unique").on(table.objectKey),
    index("idx_stored_files_owner_user_id").on(table.ownerUserId),
    index("idx_stored_files_folder").on(table.folder),
  ]
);

// ─── RATE LIMIT BUCKETS (durable limiter) ─────────────────────────────────
export const rateLimitBuckets = pgTable("rate_limit_buckets", {
  bucketKey: text("bucket_key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  hitCount: integer("hit_count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── RELATIONS ──────────────────────────────────────────────────────────────

export const usersRelations = relations(users, ({ one, many }) => ({
  clientProfile: one(clientProfiles, {
    fields: [users.id],
    references: [clientProfiles.userId],
  }),
  specialistProfile: one(specialistProfiles, {
    fields: [users.id],
    references: [specialistProfiles.userId],
  }),
  notifications: many(notifications),
  tickets: many(tickets),
  messages: many(messages),
  transactions: many(transactions),
  reviews: many(reviews),
  auditLogs: many(auditLogs),
}));

export const clientProfilesRelations = relations(
  clientProfiles,
  ({ one, many }) => ({
    user: one(users, {
      fields: [clientProfiles.userId],
      references: [users.id],
    }),
    province: one(provinces, {
      fields: [clientProfiles.provinceId],
      references: [provinces.id],
    }),
    city: one(cities, {
      fields: [clientProfiles.cityId],
      references: [cities.id],
    }),
    requests: many(requests),
  })
);

export const specialistProfilesRelations = relations(
  specialistProfiles,
  ({ one, many }) => ({
    user: one(users, {
      fields: [specialistProfiles.userId],
      references: [users.id],
    }),
    province: one(provinces, {
      fields: [specialistProfiles.provinceId],
      references: [provinces.id],
    }),
    city: one(cities, {
      fields: [specialistProfiles.cityId],
      references: [cities.id],
    }),
    services: many(specialistServices),
    offers: many(offers),
    reviews: many(reviews),
    verificationDocuments: many(verificationDocuments),
    settlements: many(settlements),
    portfolio: many(specialistPortfolio),
    bankCards: many(specialistBankCards),
  })
);

export const specialistPortfolioRelations = relations(
  specialistPortfolio,
  ({ one }) => ({
    specialist: one(specialistProfiles, {
      fields: [specialistPortfolio.specialistId],
      references: [specialistProfiles.id],
    }),
    category: one(categories, {
      fields: [specialistPortfolio.categoryId],
      references: [categories.id],
    }),
  })
);

export const specialistBankCardsRelations = relations(
  specialistBankCards,
  ({ one }) => ({
    specialist: one(specialistProfiles, {
      fields: [specialistBankCards.specialistId],
      references: [specialistProfiles.id],
    }),
  })
);

export const userBlocksRelations = relations(userBlocks, ({ one }) => ({
  blocker: one(users, {
    fields: [userBlocks.blockerId],
    references: [users.id],
  }),
  blocked: one(users, {
    fields: [userBlocks.blockedId],
    references: [users.id],
  }),
  conversation: one(conversations, {
    fields: [userBlocks.conversationId],
    references: [conversations.id],
  }),
}));

export const provincesRelations = relations(provinces, ({ many }) => ({
  cities: many(cities),
  clientProfiles: many(clientProfiles),
  specialistProfiles: many(specialistProfiles),
}));

export const citiesRelations = relations(cities, ({ one }) => ({
  province: one(provinces, {
    fields: [cities.provinceId],
    references: [provinces.id],
  }),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
  }),
  children: many(categories),
  services: many(services),
  requests: many(requests),
}));

export const servicesRelations = relations(services, ({ one, many }) => ({
  category: one(categories, {
    fields: [services.categoryId],
    references: [categories.id],
  }),
  specialists: many(specialistServices),
  requests: many(requests),
}));

export const specialistServicesRelations = relations(
  specialistServices,
  ({ one }) => ({
    specialist: one(specialistProfiles, {
      fields: [specialistServices.specialistId],
      references: [specialistProfiles.id],
    }),
    service: one(services, {
      fields: [specialistServices.serviceId],
      references: [services.id],
    }),
  })
);

export const requestsRelations = relations(requests, ({ one, many }) => ({
  client: one(clientProfiles, {
    fields: [requests.clientId],
    references: [clientProfiles.id],
  }),
  user: one(users, {
    fields: [requests.userId],
    references: [users.id],
  }),
  category: one(categories, {
    fields: [requests.categoryId],
    references: [categories.id],
  }),
  service: one(services, {
    fields: [requests.serviceId],
    references: [services.id],
  }),
  province: one(provinces, {
    fields: [requests.provinceId],
    references: [provinces.id],
  }),
  city: one(cities, {
    fields: [requests.cityId],
    references: [cities.id],
  }),
  selectedSpecialist: one(specialistProfiles, {
    fields: [requests.selectedSpecialistId],
    references: [specialistProfiles.id],
  }),
  offers: many(offers),
  reviews: many(reviews),
  transactions: many(transactions),
  disputes: many(disputes),
}));

export const offersRelations = relations(offers, ({ one }) => ({
  request: one(requests, {
    fields: [offers.requestId],
    references: [requests.id],
  }),
  specialist: one(specialistProfiles, {
    fields: [offers.specialistId],
    references: [specialistProfiles.id],
  }),
  user: one(users, {
    fields: [offers.userId],
    references: [users.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ many }) => ({
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, {
    fields: [transactions.userId],
    references: [users.id],
  }),
  request: one(requests, {
    fields: [transactions.requestId],
    references: [requests.id],
  }),
  offer: one(offers, {
    fields: [transactions.offerId],
    references: [offers.id],
  }),
  escrow: one(escrows, {
    fields: [transactions.id],
    references: [escrows.transactionId],
  }),
}));

export const escrowsRelations = relations(escrows, ({ one }) => ({
  transaction: one(transactions, {
    fields: [escrows.transactionId],
    references: [transactions.id],
  }),
  request: one(requests, {
    fields: [escrows.requestId],
    references: [requests.id],
  }),
  client: one(clientProfiles, {
    fields: [escrows.clientId],
    references: [clientProfiles.id],
  }),
  specialist: one(specialistProfiles, {
    fields: [escrows.specialistId],
    references: [specialistProfiles.id],
  }),
}));

export const reviewsRelations = relations(reviews, ({ one }) => ({
  request: one(requests, {
    fields: [reviews.requestId],
    references: [requests.id],
  }),
  reviewer: one(users, {
    fields: [reviews.reviewerId],
    references: [users.id],
  }),
  specialist: one(specialistProfiles, {
    fields: [reviews.specialistId],
    references: [specialistProfiles.id],
  }),
}));

export const disputesRelations = relations(disputes, ({ one }) => ({
  request: one(requests, {
    fields: [disputes.requestId],
    references: [requests.id],
  }),
  transaction: one(transactions, {
    fields: [disputes.transactionId],
    references: [transactions.id],
  }),
  filedBy: one(users, {
    fields: [disputes.filedById],
    references: [users.id],
  }),
  decidedByUser: one(users, {
    fields: [disputes.decidedBy],
    references: [users.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));

export const refundsRelations = relations(refunds, ({ one }) => ({
  request: one(requests, {
    fields: [refunds.requestId],
    references: [requests.id],
  }),
  payment: one(payments, {
    fields: [refunds.paymentId],
    references: [payments.id],
  }),
  customer: one(users, {
    fields: [refunds.customerId],
    references: [users.id],
  }),
  reviewer: one(users, {
    fields: [refunds.reviewedBy],
    references: [users.id],
  }),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  user: one(users, {
    fields: [tickets.userId],
    references: [users.id],
  }),
  assignedToUser: one(users, {
    fields: [tickets.assignedTo],
    references: [users.id],
  }),
  messages: many(ticketMessages),
  events: many(ticketEvents),
}));

export const ticketEventsRelations = relations(ticketEvents, ({ one }) => ({
  ticket: one(tickets, {
    fields: [ticketEvents.ticketId],
    references: [tickets.id],
  }),
  actor: one(users, {
    fields: [ticketEvents.actorId],
    references: [users.id],
  }),
}));

export const ticketMessagesRelations = relations(ticketMessages, ({ one }) => ({
  ticket: one(tickets, {
    fields: [ticketMessages.ticketId],
    references: [tickets.id],
  }),
  sender: one(users, {
    fields: [ticketMessages.senderId],
    references: [users.id],
  }),
}));

// ─── DYNAMIC RBAC (ENTERPRISE) ──────────────────────────────────────────────
// Roles and permissions are database-driven, never hardcoded in UI code.

export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 50 }).notNull().unique(),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  isSystem: boolean("is_system").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  sourceRoleId: uuid("source_role_id"), // used when duplicated from another role
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const permissions = pgTable("permissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 120 }).notNull().unique(),
  name: varchar("name", { length: 150 }).notNull(),
  module: varchar("module", { length: 50 }).notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_role_permissions_permission_id").on(table.permissionId),
    uniqueIndex("idx_role_permission_unique").on(table.roleId, table.permissionId),
  ]
);

// ─── USER ROLES (APP-FACING RBAC) ───────────────────────────────────────────
// Maps platform users (users table) to roles (roles table). The users.role
// enum remains the primary role for the marketplace flows; this table is the
// enterprise RBAC layer used for permission evaluation and audit.

export const userRoles = pgTable(
  "user_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_user_roles_user_role_unique").on(table.userId, table.roleId),
    index("idx_user_roles_user_id").on(table.userId),
    index("idx_user_roles_role_id").on(table.roleId),
  ]
);

// ─── INTERNAL SYSTEM USERS (STAFF) ─────────────────────────────────────────

export const systemUsers = pgTable("system_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /**
   * The identity row this staff profile belongs to.
   *
   * `users` is the ONLY authentication subject (sessions are keyed to
   * `users.id`), so a staff member is created as a pair: a `users` row that
   * holds the username + password verifier + role, and this `system_users`
   * row that holds the organizational profile, status and audit target.
   * Every panel action (suspend / disable / reset password / delete) writes
   * through to the linked `users` row so it takes effect at the next login.
   * NULL only for legacy/seeded rows that never had a login.
   */
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  phone: varchar("phone", { length: 15 }).notNull().unique(),
  email: varchar("email", { length: 255 }),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull(),
  roleId: uuid("role_id")
    .notNull()
    .references(() => roles.id),
  isActive: boolean("is_active").notNull().default(true),
  mustResetPassword: boolean("must_reset_password").notNull().default(false),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  lastLoginIp: varchar("last_login_ip", { length: 50 }),
  forcedLogoutAt: timestamp("forced_logout_at", { withTimezone: true }),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: text("suspended_reason"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_system_users_role_id").on(table.roleId),
    uniqueIndex("idx_system_users_user_id_unique").on(table.userId),
  ]
);

// ─── ADMIN ACTIVITY LOG ─────────────────────────────────────────────────────

export const adminActivityLogs = pgTable("admin_activity_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Actor id — the platform user performing the action. Text so it can
  // reference the app users table (usr_admin_1 etc.).
  systemUserId: text("system_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  userName: varchar("user_name", { length: 200 }).notNull(),
  roleName: varchar("role_name", { length: 100 }).notNull(),
  action: varchar("action", { length: 300 }).notNull(),
  module: varchar("module", { length: 50 }).notNull(),
  ipAddress: varchar("ip_address", { length: 50 }),
  userAgent: text("user_agent"),
  entityType: varchar("entity_type", { length: 50 }),
  entityId: text("entity_id"),
  browser: varchar("browser", { length: 60 }),
  os: varchar("os", { length: 60 }),
  result: varchar("result", { length: 20 }).notNull().default("success"),
  details: jsonb("details").$type<Record<string, unknown>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_admin_activity_logs_system_user_id").on(table.systemUserId),
  ]
);

// ─── RELATIONS (RBAC & STAFF) ───────────────────────────────────────────────

export const rolesRelations = relations(roles, ({ many }) => ({
  permissions: many(rolePermissions),
  systemUsers: many(systemUsers),
}));

export const permissionsRelations = relations(permissions, ({ many }) => ({
  roles: many(rolePermissions),
}));

export const rolePermissionsRelations = relations(rolePermissions, ({ one }) => ({
  role: one(roles, {
    fields: [rolePermissions.roleId],
    references: [roles.id],
  }),
  permission: one(permissions, {
    fields: [rolePermissions.permissionId],
    references: [permissions.id],
  }),
}));

export const systemUsersRelations = relations(systemUsers, ({ one, many }) => ({
  role: one(roles, {
    fields: [systemUsers.roleId],
    references: [roles.id],
  }),
  activityLogs: many(adminActivityLogs),
}));

export const adminActivityLogsRelations = relations(
  adminActivityLogs,
  ({ one }) => ({
    systemUser: one(systemUsers, {
      fields: [adminActivityLogs.systemUserId],
      references: [systemUsers.id],
    }),
  })
);

// ─── STAFF INTERNAL NOTIFICATIONS ───────────────────────────────────────────
// Role-targeted notifications for internal staff (not platform users).

export const staffNotifications = pgTable("staff_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  targetRoleKey: varchar("target_role_key", { length: 50 }).notNull(),
  targetUserId: uuid("target_user_id").references(() => systemUsers.id, {
    onDelete: "cascade",
  }),
  category: varchar("category", { length: 50 }).notNull(),
  severity: varchar("severity", { length: 20 }).notNull().default("info"),
  title: varchar("title", { length: 300 }).notNull(),
  body: text("body"),
  link: text("link"),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
},
  (table) => [
    index("idx_staff_notifications_target_user_id").on(table.targetUserId),
  ]
);

export const staffNotificationsRelations = relations(
  staffNotifications,
  ({ one }) => ({
    targetUser: one(systemUsers, {
      fields: [staffNotifications.targetUserId],
      references: [systemUsers.id],
    }),
  })
);

// ─── KARIXO AUTONOMOUS AGENT AUDIT & DECISION LOGS ──────────────────────────
// Full oversight log for all AI decisions: semantic search, matchmaking,
// automated operations, 24/7 support replies, and security/fraud flags.

export const agentAuditLogs = pgTable(
  "agent_audit_logs",
  {
    id: text("id").primaryKey(),
    actionType: varchar("action_type", { length: 50 }).notNull(), // smart_search, matchmaking, support_chat, fraud_guard, auto_operation
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    entityType: varchar("entity_type", { length: 50 }), // request, specialist, conversation, escrow
    entityId: text("entity_id"),
    inputSummary: text("input_summary").notNull(),
    outputSummary: text("output_summary").notNull(),
    reasoning: text("reasoning"),
    confidenceScore: integer("confidence_score").notNull().default(90), // 0 to 100
    status: varchar("status", { length: 30 }).notNull().default("auto_executed"), // auto_executed, flagged_for_review, approved, overridden, rejected
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewNote: text("review_note"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_agent_audit_action_type").on(table.actionType),
    index("idx_agent_audit_status").on(table.status),
    index("idx_agent_audit_created_at").on(table.createdAt),
  ]
);

export const agentAuditLogsRelations = relations(agentAuditLogs, ({ one }) => ({
  user: one(users, {
    fields: [agentAuditLogs.userId],
    references: [users.id],
  }),
  reviewer: one(users, {
    fields: [agentAuditLogs.reviewedBy],
    references: [users.id],
  }),
}));
