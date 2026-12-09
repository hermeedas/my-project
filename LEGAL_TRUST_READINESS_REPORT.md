# KARIXO — LEGAL & TRUST READINESS REPORT

**Date:** 2026-08-23  
**Branch:** arena/01a02dc7-karixo-platform  
**Scope:** Repository-level audit — Legal, Privacy, Trust & Compliance  

---

## 1. EXECUTIVE SUMMARY

Karixo is a **services marketplace** connecting clients with specialists in Iran. The platform has a well-structured Terms of Service (40 sections), comprehensive backend security, and honest user-facing language. The Terms explicitly define Karixo's role as a marketplace facilitator, not a bank, escrow provider, or guarantor of service quality.

**Key Strength:**
- Terms, FAQ, landing page, and backend code all convey the same message
- Payment is described as "پرداخت محافظت‌شده" (protected payment tracking), NOT "escrow" or "guaranteed payment"
- Karixo explicitly states it is NOT a bank, custodial wallet, or legal escrow provider

**Key Risk:**
- No separate Privacy Policy document (privacy is embedded in Terms section 31)
- No account deletion flow implemented in code
- Verification documents stored as file URLs (not just status)
- Some "about page" statistics appear to be placeholder numbers

---

## 2. CURRENT BUSINESS MODEL

### FACT (from Repository Evidence)

| Aspect | Evidence |
|--------|----------|
| **Platform Type** | Two-sided marketplace for services |
| **Revenue Model** | Commission (default 10%, configurable per category) |
| **Payment Processing** | Via external payment gateway (ZarinPal/Zibal) |
| **Payment Tracking** | Server-side ledger, escrow records, wallet (derived cache) |
| **Settlement** | To specialist's verified bank card (IBAN) |
| **Contract** | Created between client and specialist (Karixo is facilitator) |
| **Dispute Resolution** | Internal arbitration with evidence review |
| **Subscription** | NOT implemented |
| **Karixo as Custodian** | Explicitly NOT — Terms section 13, 17 |

### RISK
None — the business model is clearly defined and consistently implemented.

### RECOMMENDATION
No change needed. The model is honest and well-aligned.

---

## 3. PLATFORM ROLE

### FACT

Karixo's role at each stage:

| Stage | Karixo Does | Karixo Does NOT |
|-------|-------------|-----------------|
| Discovery | Search, filter, display specialists | Guarantee quality |
| Profile | Show verification status, ratings, portfolio | Certify professional qualifications |
| Offer | Facilitate offer submission/comparison | Set prices |
| Contract | Create financial snapshot (fee policy frozen) | Act as contracting party |
| Payment | Track via gateway, record in ledger | Hold funds as bank/escrow |
| Chat | Provide messaging with anti-circumvention | Monitor all messages |
| Delivery | Track completion status | Perform quality control |
| Dispute | Arbitrate with evidence review | Guarantee outcome |
| Settlement | Record payable, facilitate IBAN transfer | Hold custodial balance |
| Review | Collect transaction-linked reviews | Verify review content |

### RISK
None — the role is clearly defined in Terms and implemented in code.

---

## 4. KEY FACTS

| # | Fact | Source |
|---|------|--------|
| 1 | Terms are versioned (v1.1.0), acceptance tracked with timestamp | `terms.ts`, `users.accepted_terms` |
| 2 | Terms explicitly state Karixo is NOT a bank or legal escrow | Terms section 17 |
| 3 | Payment amounts are server-derived, never from client | `payments.ts` |
| 4 | Wallet is a derived cache from ledger, not custodial | `wallet-service.ts` |
| 5 | `setBalance()` throws `MANUAL_BALANCE_EDIT_FORBIDDEN` | `wallet-service.ts` |
| 6 | Card numbers stored as masked PAN + SHA-256 hash only | `specialistBankCards` schema |
| 7 | Session tokens stored as SHA-256 hashes only | `session-manager.ts` |
| 8 | OTP stored in dedicated table with exponential backoff | `otp-challenge-service.ts` |
| 9 | Anti-circumvention detects phone/email/social sharing in chat | `antiCircumvention.ts` |
| 10 | Reviews require transaction link (unique index) | `reviews` schema |
| 11 | Verification levels: BASIC → VERIFIED → PROFESSIONALLY_VERIFIED → TRUSTED | `verificationSystem.ts` |
| 12 | Trust score is server-calculated, not client-controlled | `trustEngine.ts` |
| 13 | Dispute blocks settlement (explicit check) | `escrows/[id]/process/route.ts` |
| 14 | Refund cumulative bound enforced | `refundBounds.ts` |
| 15 | Admin activity logs track all staff actions | `adminActivityLogs` schema |
| 16 | Financial audit logs for all payment events | `financialAuditLogs` schema |
| 17 | Chat security logs for circumvention detection | `chatSecurityLogs` schema |
| 18 | User blocks prevent messaging in both directions | `chat/messages/route.ts` |
| 19 | Terms section 33 explicitly limits Karixo's liability | Terms page |
| 20 | Terms section 38 states Iranian law governs | Terms page |

---

## 5. CRITICAL FINDINGS

### C1: No Separate Privacy Policy

**FACT:** Privacy is covered in Terms section 31 (one paragraph). No dedicated `/privacy` page exists.

**RISK:** 
- Iranian e-commerce regulations expect a clear, accessible privacy policy
- Users cannot easily find what data is collected, how it's used, or how to request deletion
- International best practice requires separate, detailed privacy policy

**RECOMMENDATION:**
- Create `/privacy` page with detailed data handling information
- Link from footer, registration, and Terms
- **Priority: BEFORE MVP LAUNCH** (simple page, high trust impact)

### C2: No Account Deletion Flow

**FACT:** Terms section 36 mentions account deletion, but no API endpoint or UI exists for user-initiated deletion.

**RISK:**
- Users expect to be able to delete their accounts
- Regulatory expectation (data subject rights)
- Trust issue if users cannot leave

**RECOMMENDATION:**
- Create `DELETE /api/users/profile` endpoint
- Soft-delete with data retention for financial records (required by law)
- **Priority: BEFORE MVP LAUNCH** (basic implementation)

### C3: Verification Documents Stored as File URLs

**FACT:** `verification_documents.file_url` stores the URL to the uploaded document (national card, selfie, license). The actual file is in Supabase Storage.

**RISK:**
- If storage permissions are misconfigured, documents could be accessible
- Documents contain sensitive identity information
- No automatic expiration/deletion of old documents

**RECOMMENDATION:**
- Verify Supabase Storage bucket permissions (private by default for documents)
- Add document retention policy (delete after verification decision + 90 days)
- Consider storing only verification result, not the document itself
- **Priority: HIGH** (before collecting real documents)

---

## 6. HIGH PRIORITY

### H1: About Page Statistics May Be Placeholder

**FACT:** About page shows "۱۰۰۰+ متخصص تایید شده", "۲۱۰۰+ پروژه موفق", "۴.۸ میانگین رضایت". These appear to be hardcoded placeholders, not live data.

**RISK:** If real numbers are much lower, users may feel deceived. If higher, it's a missed opportunity.

**RECOMMENDATION:**
- Either pull real statistics from database
- Or use more honest language: "متخصصین در حال رشد" instead of specific numbers
- **Priority: BEFORE MVP LAUNCH** (trust impact)

### H2: Footer Shows License Badges Without Verification

**FACT:** Footer shows "اینماد", "ساماندهی", "اتحادیه کشوری" badges. These are Iranian e-commerce trust marks that require actual registration.

**RISK:** Displaying these without actual registration is misleading and potentially illegal.

**RECOMMENDATION:**
- Remove badges until actual registration is obtained
- Or add "در حال دریافت" (pending) status
- **Priority: BEFORE MVP LAUNCH** (legal risk)

### H3: No Cookie Consent Banner

**FACT:** Terms section 32 mentions cookies, but no cookie consent banner exists in the UI.

**RISK:** 
- Iranian regulations may require explicit consent for non-essential cookies
- Cloudflare Web Analytics uses cookies

**RECOMMENDATION:**
- Add simple cookie consent banner for analytics cookies
- **Priority: BEFORE MVP LAUNCH** (simple implementation)

### H4: Contact Page Shows Potentially Placeholder Phone

**FACT:** Footer and contact page show "۰۲۱-۱۲۳۴۵۶۷۸" which appears to be a placeholder.

**RISK:** Users calling a non-existent number will lose trust.

**RECOMMENDATION:**
- Update with real phone number or remove until available
- **Priority: BEFORE MVP LAUNCH**

---

## 7. MEDIUM PRIORITY

### M1: No Separate Content Policy

**FACT:** Content rules are in Terms section 22-25. No dedicated content policy page.

**RISK:** Users may not read the full Terms to find content rules.

**RECOMMENDATION:**
- Extract content rules to a separate section or page
- **Priority: POST MVP** (can be added later)

### M2: No Formal Report Workflow UI

**FACT:** Backend has `isReported` on reviews and `user_blocks` table. But no dedicated "Report User" or "Report Message" UI is visible in the codebase.

**RISK:** Users cannot easily report bad behavior.

**RECOMMENDATION:**
- Add report button on profiles, messages, and reviews
- Create `reports` table if needed
- **Priority: BEFORE MVP LAUNCH** (basic report button)

### M3: No Moderation Queue for Uploaded Content

**FACT:** File uploads go directly to storage. No moderation queue for images/files.

**RISK:** Inappropriate content could be uploaded and displayed immediately.

**RECOMMENDATION:**
- Add basic content moderation (at least for profile images and portfolio)
- **Priority: POST MVP** (can add moderation queue later)

### M4: Verification Documents Not Auto-Expired

**FACT:** `verification_documents` has `expires_at` field but no cleanup mechanism.

**RISK:** Old identity documents accumulate in storage.

**RECOMMENDATION:**
- Add cleanup job for expired/rejected documents
- **Priority: POST MVP**

### M5: No Data Portability Feature

**FACT:** No endpoint for users to download their data.

**RISK:** Regulatory expectation for data portability.

**RECOMMENDATION:**
- Add "Export My Data" feature
- **Priority: POST MVP**

---

## 8. LOW PRIORITY

### L1: No Formal Anti-Fraud Team/Process

**FACT:** Technical fraud detection exists (risk events, chat security logs), but no documented operational process.

**RISK:** Fraud cases may not be reviewed promptly.

**RECOMMENDATION:**
- Document fraud review process
- **Priority: POST MVP**

### L2: No Formal SLA for Dispute Resolution

**FACT:** Terms mention dispute resolution but no timeline commitment.

**RISK:** Users may expect faster resolution than delivered.

**RECOMMENDATION:**
- Add expected resolution time to Terms or FAQ
- **Priority: POST MVP**

### L3: No Formal Data Breach Notification Process

**FACT:** No documented incident response plan.

**RISK:** In case of breach, response may be delayed.

**RECOMMENDATION:**
- Document incident response plan
- **Priority: POST MVP**

---

## 9. PRIVACY STATUS

### Data Collection Summary

| Data | Where Collected | Where Stored | Who Can Access | Retention |
|------|----------------|--------------|----------------|-----------|
| Phone | Registration | `users.phone` | User, Admin | Account lifetime |
| Name | Registration | `users.first_name/last_name` | User, Counterpart (after contract), Admin | Account lifetime |
| Email | Profile | `users.email` | User, Admin | Account lifetime |
| Avatar | Profile | Supabase Storage (avatars bucket) | Public | Until replaced |
| Province/City | Profile | `client_profiles/specialist_profiles` | Public (specialist), Private (client) | Account lifetime |
| IP Address | Session | `sessions.ip_address` | Admin | 7 days (session TTL) |
| User Agent | Session | `sessions.user_agent` | Admin | 7 days (session TTL) |
| Messages | Chat | `messages` table | Participants, Admin (for disputes) | Account lifetime |
| Payment Metadata | Payment | `payments/transactions` | User, Finance Admin | Permanent (financial record) |
| Card Number | Bank card | `masked_pan` + `pan_hash` only | User, Finance Admin | Account lifetime |
| Verification Docs | Verification | Supabase Storage (documents bucket) | User, KYC Admin | Until decision + retention |
| National Code | Profile | `client_profiles/specialist_profiles` | User, Admin | Account lifetime |
| OTP Code | Auth | `otp_challenges` table | Server only | 2 minutes |
| Session Token | Auth | `sessions.token_hash` (SHA-256) | Server only | 7 days |

### RISK
- National code stored in plaintext (not hashed)
- Verification documents stored as accessible URLs
- No automatic data retention/cleanup for most data

### RECOMMENDATION
- Consider hashing national codes
- Implement document retention policy
- Add data retention schedule

---

## 10. KYC / VERIFICATION STATUS

### Verification Levels (from `verificationSystem.ts`)

| Level | Requirements | What It Means |
|-------|-------------|---------------|
| **BASIC** | Phone verified | Only phone number confirmed |
| **VERIFIED** | Identity + Phone + Email + Trust ≥ 60 | Identity documents reviewed |
| **PROFESSIONALLY_VERIFIED** | Identity + Professional + License/Certificate + Trust ≥ 75 + 10+ jobs | Professional qualifications verified |
| **TRUSTED** | All above + License + Trust ≥ 90 + 20+ jobs | Highest trust level |

### What Each Verification Type Means

| Type | What's Checked | What It Does NOT Mean |
|------|---------------|----------------------|
| **Phone** | OTP confirmation | Identity verified |
| **Identity** | National card + selfie review | Professional qualified |
| **Professional** | Work experience + skills | Licensed |
| **License** | Professional license document | Quality guaranteed |
| **Certificate** | Training/education certificate | Current competency |
| **Portfolio** | Work samples reviewed | All work is authentic |

### RISK
- UI must clearly distinguish between "identity verified" and "professional qualified"
- Users may误解 "verified" as "quality guaranteed"

### RECOMMENDATION
- Ensure UI clearly shows what each verification level means
- Add tooltip explaining verification badges
- **Priority: BEFORE MVP LAUNCH** (trust impact)

---

## 11. TRUST & SAFETY STATUS

### Implemented ✅

| Feature | Status | Evidence |
|---------|--------|----------|
| Trust Score | ✅ Server-calculated, 0-100 | `trustEngine.ts` |
| Trust Levels | ✅ NEW → NORMAL → RELIABLE → TRUSTED → LIMITED → SUSPENDED | `trustEngine.ts` |
| Verification Levels | ✅ BASIC → VERIFIED → PROFESSIONALLY_VERIFIED → TRUSTED | `verificationSystem.ts` |
| Trust Badges | ✅ Database-backed | `specialistTrustBadges` schema |
| Reputation Events | ✅ Immutable timeline | `reputationEvents` schema |
| Verification Events | ✅ Audit trail | `verificationEvents` schema |
| User Blocks | ✅ Bidirectional | `userBlocks` schema |
| Chat Anti-Circumvention | ✅ Phone/email/social detection | `antiCircumvention.ts` |
| Chat Security Logs | ✅ All detections logged | `chatSecurityLogs` schema |
| Risk Events | ✅ Database-backed | `riskEvents` schema |
| Booking Risk Assessment | ✅ Per-booking scoring | `bookingRiskAssessments` schema |
| Review Reporting | ✅ `isReported` field | `reviews` schema |
| Appeal System | ✅ Database-backed | `appeals` schema |
| Dispute System | ✅ Full lifecycle | `disputes` schema |
| Account Suspension | ✅ Via admin | `users.is_active` |

### Missing / Partial

| Feature | Status | Priority |
|---------|--------|----------|
| Report User button (UI) | ❌ Not found | BEFORE MVP |
| Report Message button (UI) | ❌ Not found | BEFORE MVP |
| Content moderation queue | ❌ Not found | POST MVP |
| Fraud detection alerts (operational) | ⚠️ Technical only | POST MVP |

---

## 12. PAYMENT MODEL STATUS

### FACT

| Aspect | Implementation | Status |
|--------|---------------|--------|
| Payment Gateway | ZarinPal / Zibal / Mock (fail-closed) | ✅ |
| Amount Derivation | Server-side from contract/offer | ✅ |
| Currency | TOMAN (server-enforced) | ✅ |
| Fee Calculation | Server-side, policy-versioned | ✅ |
| Idempotency | `gateway_ref` unique + `idempotency_key` unique | ✅ |
| Escrow Records | Database-backed | ✅ |
| Wallet | Derived cache from ledger (NOT custodial) | ✅ |
| Settlement | To verified IBAN, staff-processed | ✅ |
| Refund | Full lifecycle with bounds checking | ✅ |
| Ledger | Immutable, append-only | ✅ |
| Financial Audit | All events logged | ✅ |
| Reconciliation | Service implemented | ✅ |

### User-Facing Language Alignment

| Term Used | Actual Meaning | Risk |
|-----------|---------------|------|
| "پرداخت محافظت‌شده" | Payment tracked via gateway + ledger | ✅ Honest |
| "تسویه" | Settlement recorded, IBAN transfer | ✅ Honest |
| "کارمزد" | Commission deducted from specialist | ✅ Honest |
| "بازگشت وجه" | Refund processed via gateway | ✅ Honest |
| "قرارداد" | Financial snapshot between parties | ✅ Honest |

### RISK
None — the payment model is honest and well-implemented.

---

## 13. POLICY STATUS

| Policy | Status | Location |
|--------|--------|----------|
| Terms of Service | ✅ FOUND (40 sections, v1.1.0) | `/terms` |
| Privacy Policy | ⚠️ PARTIAL (in Terms section 31) | Embedded in Terms |
| Marketplace Rules | ✅ FOUND (in Terms sections 8, 24-26) | `/terms` |
| Prohibited Activities | ✅ FOUND (Terms sections 24-25) | `/terms` |
| Report Policy | ⚠️ PARTIAL (mentioned in Terms) | No dedicated page |
| Content Policy | ⚠️ PARTIAL (Terms section 22) | No dedicated page |
| Cancellation Policy | ✅ FOUND (Terms section 15) | `/terms` |
| Dispute Policy | ✅ FOUND (Terms section 18) | `/terms` |
| KYC/Verification Policy | ✅ FOUND (Terms section 28) | `/terms` |
| Account Suspension Policy | ✅ FOUND (Terms section 29) | `/terms` |
| Data Retention Policy | ❌ NOT FOUND | — |
| Cookie Policy | ⚠️ PARTIAL (Terms section 32) | No dedicated page |
| Refund Policy | ✅ FOUND (Terms section 16) | `/terms` |

---

## 14. CODE / POLICY MISMATCHES

### M1: Terms Say "One Account Per Person" — Code Allows Multiple

**FACT:** Terms section 4: "هر فرد مجاز به یک حساب فعال است." But the code only checks phone uniqueness, not identity-level deduplication.

**RISK:** Users could create multiple accounts with different phone numbers.

**RECOMMENDATION:**
- Add identity-level deduplication check (national code)
- **Priority: POST MVP** (can add later)

### M2: Terms Mention "Report" — No Report UI Exists

**FACT:** Terms section 24 mentions reporting, but no report button exists in the UI.

**RISK:** Users expect a report mechanism.

**RECOMMENDATION:**
- Add basic report functionality
- **Priority: BEFORE MVP LAUNCH**

### M3: Terms Say "Account Deletion" — No Deletion Flow

**FACT:** Terms section 36 describes account deletion, but no API/UI exists.

**RISK:** Users expect to be able to delete accounts.

**RECOMMENDATION:**
- Implement basic account deletion
- **Priority: BEFORE MVP LAUNCH**

---

## 15. REQUIRED TECHNICAL CHANGES

| # | Change | Priority | Effort |
|---|--------|----------|--------|
| T1 | Create `/api/users/profile` DELETE endpoint for account deletion | BEFORE MVP | 1 day |
| T2 | Add `reports` table and report API endpoints | BEFORE MVP | 1 day |
| T3 | Add document retention cleanup job | POST MVP | 0.5 day |
| T4 | Add data export endpoint | POST MVP | 1 day |
| T5 | Consider hashing national codes | POST MVP | 0.5 day |

---

## 16. REQUIRED PRODUCT / UX CHANGES

| # | Change | Priority | Effort |
|---|--------|----------|--------|
| U1 | Create `/privacy` page with detailed data handling info | BEFORE MVP | 1 day |
| U2 | Add "Report" button on profiles, messages, reviews | BEFORE MVP | 0.5 day |
| U3 | Add "Delete Account" option in settings | BEFORE MVP | 0.5 day |
| U4 | Update About page statistics or use honest language | BEFORE MVP | 0.5 day |
| U5 | Remove or mark placeholder license badges in footer | BEFORE MVP | 0.5 day |
| U6 | Add cookie consent banner | BEFORE MVP | 0.5 day |
| U7 | Update contact phone number or remove placeholder | BEFORE MVP | 0.5 day |
| U8 | Add verification level tooltips explaining what each means | BEFORE MVP | 0.5 day |

---

## 17. REQUIRED OPERATIONAL CHANGES

| # | Change | Priority | Effort |
|---|--------|----------|--------|
| O1 | Register for ایننماد (if not done) | BEFORE MVP | External |
| O2 | Register for ساماندهی (if not done) | BEFORE MVP | External |
| O3 | Document fraud review process | POST MVP | 0.5 day |
| O4 | Document incident response plan | POST MVP | 0.5 day |
| O5 | Set up document retention schedule | POST MVP | 0.5 day |

---

## 18. MVP LAUNCH ROADMAP

### STEP 1: Trust-Critical Pages (1-2 days)

**WHAT:** Create `/privacy` page, update footer badges, fix contact info

**WHY:** Users need to trust the platform before registering

**PRIORITY:** CRITICAL

**DEPENDENCY:** None

**BEFORE/AFTER LAUNCH:** BEFORE

**RISK IF SKIPPED:** Low trust, potential legal issue with fake badges

---

### STEP 2: Report & Delete Flows (1-2 days)

**WHAT:** Add report buttons, implement account deletion API

**WHY:** Terms promise these features; users expect them

**PRIORITY:** HIGH

**DEPENDENCY:** None

**BEFORE/AFTER LAUNCH:** BEFORE

**RISK IF SKIPPED:** Terms/code mismatch, user frustration

---

### STEP 3: Cookie Consent & Verification Clarity (0.5 day)

**WHAT:** Add cookie banner, add verification tooltips

**WHY:** Regulatory compliance, user understanding

**PRIORITY:** MEDIUM

**DEPENDENCY:** None

**BEFORE/AFTER LAUNCH:** BEFORE

**RISK IF SKIPPED:** Minor compliance gap

---

### STEP 4: Document Retention & Data Cleanup (POST MVP)

**WHAT:** Implement document retention, data export

**WHY:** Data minimization, regulatory compliance

**PRIORITY:** MEDIUM

**DEPENDENCY:** None

**BEFORE/AFTER LAUNCH:** AFTER

**RISK IF SKIPPED:** Data accumulation, minor compliance gap

---

### STEP 5: Content Moderation & Fraud Operations (POST MVP)

**WHAT:** Moderation queue, fraud review process

**WHY:** Scale requirements

**PRIORITY:** LOW

**DEPENDENCY:** User growth

**BEFORE/AFTER LAUNCH:** AFTER

**RISK IF SKIPPED:** Content quality issues at scale

---

## FINAL STATUS

### 🟡 READY WITH CONDITIONS

**Reason:** The repository is architecturally sound, legally structured, and trust-oriented. The Terms are comprehensive and honest. The backend correctly implements what the Terms promise. However, a few trust-critical items (Privacy page, Report/Delete flows, placeholder badges) should be addressed before attracting real users.

### Conditions for Launch:

1. ✅ Create `/privacy` page (1 day)
2. ✅ Add report buttons (0.5 day)
3. ✅ Implement account deletion (1 day)
4. ✅ Fix placeholder badges/contact info (0.5 day)
5. ✅ Add cookie consent banner (0.5 day)

**Total effort: ~3.5 days**

### What's Already Strong:

- ✅ Terms are comprehensive, honest, and versioned
- ✅ Payment model is transparent and well-implemented
- ✅ Trust/verification system is sophisticated
- ✅ Anti-circumvention protection exists
- ✅ Financial integrity is excellent
- ✅ Security is production-grade
- ✅ User-facing language is honest (no false promises)

---

**End of Report**
