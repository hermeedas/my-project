# KARIXO TRUST INFRASTRUCTURE — CURRENT STATE AUDIT
### Repository Forensic Audit Before Implementation — Part 1

**تاریخ:** 2026-08-12
**هدف:** بررسی دقیق تمام سیستم‌های موجود برای REUSE, EXTEND, MINIMAL SAFE REFACTOR

---

## 1. User Model

**فایل:** `src/db/schema.ts` — `users` table
- id text PK, phone unique, email, passwordHash, firstName/lastName, avatarUrl, role enum (guest, client, specialist, moderator, support_agent, financial_manager, admin, super_admin), isActive, isVerified, lastLoginAt, phoneVerifiedAt, emailVerifiedAt, otpCode/Expires, refreshToken, acceptedTerms, termsVersion, termsAcceptedAt, createdAt, updatedAt
- Indexes: phone, role, createdAt
- Relations: clientProfile, specialistProfile, notifications, tickets, messages, transactions, reviews, auditLogs
- **وضعیت:** کامل، قابل reuse

## 2. Specialist Profile

**فایل:** `schema.ts` — `specialistProfiles`
- id PK, userId FK unique, nationalCode, birthDate, provinceId, cityId, address, bio, experienceYears, skills jsonb string[], verificationStatus enum (pending, approved, rejected), rating decimal 3,2, totalReviews, completedJobs, cancelledJobs, responseTimeMinutes, isAvailable, commissionRate, maxTravelDistance, minProjectPrice, hourlyRate, workHours jsonb {days, start, end}, workHistory jsonb[], trustScore integer 0-100
- Relations: user, province, city, services, offers, reviews, verificationDocuments, settlements, portfolio, bankCards
- **وضعیت:** کامل، دارای trustScore, verificationStatus — قابل reuse

## 3. Customer Profile

**فایل:** `schema.ts` — `clientProfiles`
- id PK, userId unique, nationalCode, birthDate, provinceId, cityId, address, postalCode, totalRequests, totalSpent decimal
- Relations: user, province, city, requests
- **وضعیت:** پایه، نیاز به توسعه reliability (ما customer_booking_stats اضافه کردیم)

## 4. Roles & Permissions

**فایل:** `schema.ts` — `roles`, `permissions`, `rolePermissions`, `userRoles`, `systemUsers`
- roles: id uuid, key unique (admin, moderator...), name, description, isSystem, isActive
- permissions: id, key unique (e.g. request.create, payment.verify), name, module, description
- rolePermissions: roleId + permissionId unique
- userRoles: userId + roleId unique
- systemUsers: phone, email, firstName/lastName, roleId FK, isActive, mustResetPassword, lastLogin, forcedLogout, status, suspended
- RBAC: `src/core/auth/rbac.ts` — requirePermission, getAllowedActions
- **وضعیت:** Enterprise RBAC کامل، قابل reuse

## 5. Trust Score

**موجود:**
- `specialistProfiles.trustScore` integer 0-100 — محاسبه سرور ساید در profile updates (نیاز به بررسی دقیق محاسبه)
- `specialistBookingStats.bookingReliabilityScore` integer 0-100 — از bookingReliability.ts (7 پارامتر)
- `customerBookingStats.reliabilityScore` integer 0-100 — از customerReliability.ts
- **وضعیت:** دو Trust Score جدا (اصلی و رزرو) — خوب، Trust اصلی خراب نمی‌شود — قابل reuse و harden

## 6. Reliability

**فایل:** `src/core/booking/bookingReliability.ts`
- calculateReliability: total, completed, cancelledBySpec/Client, noShow, delayedStart, avgResponse, rating → weighted 35/20/15/15/10/5 → reliabilityScore 0-100 + trustLevel
- getTrustLevel: trusted 90+, reliable 75+, normal 50+, limited <50
- shouldLimitBooking, calculateDailyCapacityAdjustment, checkCustomerActiveBookingLimit, detectSpamBooking
- **وضعیت:** کامل، قابل reuse

**فایل:** `src/core/booking/customerReliability.ts`
- similar for customer, 5 params, levels trusted 90+, reliable 75+, normal 50+, limited 25-50, blocked <25
- **وضعیت:** کامل

## 7. Verification

**فایل:** `schema.ts` — `verificationDocuments`
- id uuid PK, specialistId FK, documentType varchar(50) (national_card, license, certificate, selfie), fileUrl text, status enum (pending, approved, rejected), reviewedBy FK users, reviewNote text, reviewedAt timestamp, createdAt
- **کمبود:** فاقد submittedAt, expiresAt, rejectionReason جدا, metadata, level
- **وضعیت:** وجود دارد اما ناقص — نیاز به EXTEND با status های بیشتر (NOT_STARTED, UNDER_REVIEW, VERIFIED, EXPIRED, SUSPENDED) و سطوح

**فایل:** `specialistProfiles.verificationStatus` enum pending/approved/rejected — نیاز به گسترش

## 8. Booking

**فایل:** `schema.ts` — `bookings` (15 ستون اولیه + 8 ستون hardening + 8 ستون trust safety = 31 ستون)
- id text PK, specialistId, clientId, userId, serviceId, requestId, offerId, transactionId, bookingDate date, startTime/endTime, status enum (15 مقدار پس از hardening), bookingType enum, price, commission, settlement, cancellationReason, notes, paymentId, escrowId, isPaid, confirmedAt, completedAt, cancelledAt, confirmationDeadline, autoReleaseAt, customerConfirmedAt, checkInAt, checkInLocation jsonb, qrCode, serviceCategory enum, bookingMode enum, depositAmount, depositPaid, remainingAmount, isDepositRequired, riskLevel, riskScore, riskReasons jsonb, createdAt, updatedAt
- Indexes: specialist, client, service, date, status, no_double_booking unique partial, user_active
- **وضعیت:** کامل و Enterprise Ready

**فایل:** `src/core/booking/bookingStateMachine.ts` — 15 status, 18 actions, secure escrow (complete → waiting_confirmation, نه settled), trust levels
- **وضعیت:** کامل، قابل reuse

## 9. Booking Events

**فایل:** `schema.ts` — `bookingEvents`
- id uuid, bookingId FK, actorId FK users, actorRole, fromStatus, toStatus, action, description, metadata jsonb, createdAt
- Index: bookingId, createdAt
- **وضعیت:** کامل، immutable audit

## 10. Payment, Escrow, Transactions, Wallets

**فایل:** `schema.ts` — `payments`, `transactions`, `escrows`, `wallets`, `refunds`, `settlements`
- payments: requestId, userId, amount, commission, settlement, status enum (created, payment_pending, paid, held_in_escrow...), gatewayRef unique (idempotency), paidAt
- transactions: userId, requestId, offerId, paymentId, amount, commission, settlement, type, method, status, gatewayRef/Token, paidAt, settledAt, refundedAt, description, metadata jsonb
- escrows: transactionId unique FK, requestId, clientId, specialistId, amount, commissionRate/Amount, settlementAmount, status, releaseRequestedAt, releasedAt
- wallets: userId unique FK, availableBalance, lockedBalance
- **State Machines:** `escrowStateMachine.ts` (10 status, 9 actions) — secure flow
- **وضعیت:** کامل و امن، قابل reuse — هیچ بازنویسی نباید شود

## 11. Reviews

**فایل:** `schema.ts` — `reviews`
- id uuid PK, requestId FK, reviewerId FK users, specialistId FK, rating 1-5, comment, isReported, reportReason, createdAt, updatedAt
- Unique: requestId + specialistId (یک review به ازای هر درخواست+متخصص)
- Relations: request, reviewer, specialist
- **کمبود:** فاقد bookingId, paymentId, verified flag, customerId, serviceId — برای Verified Reviews نیاز به booking/project reference
- **وضعیت:** وجود دارد اما نیاز به EXTEND برای verified purchase

## 12. Disputes

**فایل:** `schema.ts` — `disputes`
- id uuid, requestId FK, transactionId FK, filedById FK users, filedByRole, reason, description, evidence jsonb[], status enum (opened, under_review, waiting_evidence, decision_made, closed), decision text, decidedBy FK users, decidedAt, resolution (release_payment, refund_client, penalize_specialist, close)
- **کمبود:** فاقد fault assignment (customer fault, specialist fault, mutual, no fault, unresolved) — برای Trust Integration نیاز است
- **وضعیت:** وجود دارد، نیاز به EXTEND با fault

## 13. Chat / Conversations / Messages

**فایل:** `schema.ts` — `conversations`, `messages`, `userBlocks`, `chatSecurityLogs` (جدید 0017)
- conversations: id PK, requestId FK, bookingId FK (جدید), customerId FK users, specialistId FK specialistProfiles, status, participantIds jsonb[], lastMessageAt, lastMessagePreview, isActive, createdAt, updatedAt — Unique requestId
- messages: id uuid PK, conversationId FK, senderId FK users, content, messageType, attachmentUrl/Type, isRead, readAt, createdAt
- userBlocks: blockerId + blockedId unique, conversationId FK, reason
- chatSecurityLogs (جدید): conversationId FK, bookingId, requestId, senderId FK, messageContent, detectedType, detectedValue, riskLevel, actionTaken, isBeforeContract
- **فایل API:** `src/app/api/chat/messages/route.ts` — با Anti-Circumvention integration (detectCircumvention, isConversationBeforeContract, log to chatSecurityLogs, warning but not block)
- **وضعیت:** کامل و امن، قابل reuse

## 14. Anti-Circumvention

**فایل:** `src/core/booking/antiCircumvention.ts`
- detectCircumvention: MOBILE_REGEX (09...), PHONE_REGEX, EMAIL_REGEX, URL_REGEX, TELEGRAM_REGEX, INSTAGRAM_REGEX, hasAddressPattern (explicit "آدرس من")
- isConversationBeforeContract: check requestStatus in [created, waiting_for_offers, offers_received, specialist_selected, waiting_payment] or bookingStatus in [pending, confirmed, payment_pending]
- **وضعیت:** کامل، نه سختگیرانه، Flag+Warning+Log

## 15. Risk Engine

**فایل:** `src/core/booking/riskEngine.ts`
- assessBookingRisk: customerRisk 60% + specialistRisk 40% → overall 0-100 → LOW (allow), MEDIUM (require_approval/deposit), HIGH (block) + reasons + logged in booking_risk_assessments
- **وضعیت:** کامل، Single Risk Engine، Context-aware (customer, specialist, service, booking, amount, history, cancellation, no-show, dispute, verification)

## 16. Deposit System

**فایل:** `src/core/booking/depositSystem.ts`
- shouldRequireDepositByDefault: by service name (عروس, عکاسی, مراسم, مشاوره, کترینگ, تالار)
- calculateDeposit: isDepositRequired, depositPercentage, depositAmount, remainingAmount, 30% default
- getDepositRefundPolicy
- **فایل DB:** bookings.depositAmount, depositPaid, remainingAmount, isDepositRequired + serviceBookingConfigs.isDepositRequired, depositPercentage, depositAmount
- **وضعیت:** کامل، در Escrow نگهداری، Refund Policy اعمال

## 17. Search Ranking

**فایل:** `src/app/api/search/route.ts` — جستجو در CATEGORIES, ALL_SPECIALTIES, PROVINCES, ALL_CITIES, specialists via querySpecialists
- `src/db/specialists.ts` — querySpecialists با فیلتر province, city, specialty, search, rating, trustScore?
- **کمبود:** Trust Boost capped وجود ندارد، Ranking ترکیبی relevance, service match, location, availability, rating, experience, trust, response time, successful projects نیست — فقط relevanceScore ساده
- **وضعیت:** وجود دارد اما نیاز به EXTEND با trust boost capped

## 18. Notifications

**فایل:** `schema.ts` — `notifications`
- id uuid, userId FK, type enum (info, success, warning, error, chat, payment, verification, request, offer, system), title, body, link, isRead, readAt, metadata jsonb, createdAt
- Indexes: userId, createdAt, isRead
- **فایل:** `src/app/api/_lib/notify.ts` — createNotification
- **وضعیت:** کامل، قابل reuse — نباید سیستم موازی ساخت

## 19. Admin System

**فایل:** `schema.ts` — `systemUsers`, `roles`, `permissions`, `adminActivityLogs`, `staffNotifications`
- systemUsers: phone, email, firstName/lastName, roleId FK, isActive, mustResetPassword, lastLoginAt/Ip, forcedLogoutAt, status, suspended, createdBy
- adminActivityLogs: systemUserId FK users, userName, roleName, action, module, ip, userAgent, entityType, entityId, browser, os, result, details jsonb
- **وضعیت:** Enterprise RBAC کامل، قابل reuse

## 20. Audit Logs

**فایل:** `schema.ts` — `auditLogs`, `userActivityLogs`, `adminActivityLogs`, `bookingEvents`, `chatSecurityLogs`, `bookingRiskAssessments`
- auditLogs: userId FK, action, entityType, entityId uuid, oldValue, newValue, ip, userAgent
- userActivityLogs: userId FK, action, entityType, entityId, metadata jsonb
- **وضعیت:** کامل، immutable, auditable

## 21. System Settings

**فایل:** `schema.ts` — `systemSettings`
- id uuid, key unique, value jsonb, description, category, updatedBy FK users, createdAt, updatedAt
- Existing keys: platform.name, platform.currency, commission.default_percentage, payment.pre_payment_percentage, etc.
- New keys added: booking.auto_release_hours (24), booking.max_active_per_customer (5), booking.spam_threshold (3), booking.deposit_default_percentage (30), booking.new_specialist_direct_booking_allowed (false), booking.verified_min_trust_score (60), booking.trusted_min_completed_jobs (10), booking.customer_max_fake_bookings (3), chat.circumvention_strict_mode (false), booking.no_show_warning_threshold (1), booking.no_show_limit_threshold (3), booking.no_show_disable_threshold (5), booking.dispute_impact_score (20)
- **وضعیت:** کامل، قابل تنظیم، server-side

## 22. Migrations

**فایل:** `drizzle/meta/_journal.json` — entries 0..17
- 0000_init_schema, 0001_financial_persistence, 0002_communication_persistence, 0003_rbac_foundation, 0004_audit_entity_columns, 0005_audit_actor_fk, 0006_auth_sessions, 0007_customer_confirmed_status, 0008_specialist_role_pro, 0009_refunds_and_profile, 0010_payment_methods, 0011_favorites, 0012_terms_acceptance, 0013_completion_fields, 0014_booking_system, 0015_booking_hardening, 0016_booking_final_hardening, 0017_booking_trust_marketplace_safety
- **وضعیت:** 18 migration، همه safe (IF NOT EXISTS)

## 23. Indexes

**بررسی:** تمام جداول booking دارای Index مناسب:
- booking_settings: specialistId
- availability_rules: specialistId + unique specialist+day
- availability_exceptions: specialistId + unique specialist+date
- service_booking_configs: specialistId + unique specialist+service
- bookings: specialistId, clientId, serviceId, date, status, no_double_booking unique partial, user_active, user_status_active, specialist_status_disputed, customer_confirmed
- booking_events: bookingId, createdAt
- cancellation_policies: specialistId
- specialist_booking_stats: specialistId unique
- customer_booking_stats: clientId unique, userId unique, clientId, userId
- chat_security_logs: conversationId, senderId, detectedType
- booking_risk_assessments: bookingId
- specialist_trust_badges: specialistId + unique specialist+badgeType
- **وضعیت:** کامل

## 24. API Authorization

**فایل:** `src/app/api/_lib/slice.ts` — requireCallerUser (getCaller → users table, 401 if absent), getSpecialistProfileForUser
- `src/app/api/_lib/authorization.ts` — requirePermission, role checks
- تمام Booking APIs از requireCallerUser + role check + requirePermission + event log با actorId/role/IP استفاده می‌کنند
- Chat: Membership check (customerId vs specialistId), Block enforcement
- **وضعیت:** کامل، server-side validation

---

## خلاصه وضعیت فعلی

**کامل و قابل reuse (18):**
User, Specialist Profile (جزئی), Roles/Permissions, Trust Score (جزئی), Reliability (specialist & customer), Booking (کامل), Booking Events (کامل), Payment/Escrow/Transactions/Wallets (کامل و امن), Chat (با anti-circumvention), Anti-Circumvention (کامل), Risk Engine (کامل), Deposit (کامل), Search (پایه), Notifications (کامل), Admin (کامل), Audit Logs (کامل), System Settings (کامل), Migrations (کامل), API Authorization (کامل)

**وجود دارد اما ناقص — نیاز به EXTEND (7):**
Verification (status محدود، فاقد level, document metadata ناقص), Reviews (فاقد bookingId, verified flag, one per transaction), Disputes (فاقد fault assignment), Specialist Trust (فاقد unified Trust Engine deterministic), Customer Trust (جدید اما نیاز به Trust Center UI), Search Ranking (فاقد trust boost capped), Notifications (نیاز به verification/trust events)

**وجود ندارد — نیاز به IMPLEMENT (7):**
Trust Center (specialist & customer), Verification Levels, Trust Badges (جدول وجود دارد اما Badge generation و API و UI ندارد), Verified Reviews (نیاز به verified flag و booking reference), Reputation Timeline (جدول وجود ندارد), Appeal System (جدول وجود ندارد), Admin Trust Center (UI ندارد)

**نتیجه:** 18 سیستم کامل قابل reuse، 7 سیستم ناقص نیاز به extend، 7 سیستم جدید نیاز به implement — هیچ سیستم موازی نباید ساخت.
