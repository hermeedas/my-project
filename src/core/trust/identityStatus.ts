// ─── IDENTITY STATUS VOCABULARY — the single definition ────────────────────
// `specialist_profiles.verification_status` has historically been written with
// TWO spellings of the same approved state:
//
//   • "approved"  — admin review routes, curated seed (`specialist-seed-data`)
//   • "verified"  — dev seed (`spc_verified_dev`), older production rows
//
// At least a dozen read sites compared only `"approved"`, so one and the same
// specialist could be allowed to bid (offers accepted both spellings) while
// being invisible in the marketplace list, global search, SEO supply counts and
// staff analytics, and while the booking ladder classified them as `new`.
//
// This leaf module is the ONLY place that defines the vocabulary. It has zero
// imports so it is safe to use from client components (importing
// `@/core/trust/qualification` into the browser would drag in the 143 KB
// taxonomy + risk classifier). Server SQL filters use `identityApprovedFilter()`
// from `@/db/identity-status`, which reads the same array — so TypeScript and
// SQL can never disagree about who is approved.
//
// `identity-vocabulary.test.ts` fails the build if any other file compares
// `verificationStatus` to a raw string literal.

/** Every status value that means "identity approved". */
export const IDENTITY_APPROVED_STATUSES = ["approved", "verified"] as const;

/**
 * Document types that must BOTH be approved for the identity gate to pass.
 *
 * Dependency-free on purpose: the seed (`verification.required_documents`
 * system setting), the shared review writer (`./identityReview`) and the
 * specialist verification UI all read this one array, and none of them may
 * import the DB layer to get it. A single approved certificate/license must
 * never flip identity to approved on its own.
 *
 * Phase 1 adds the PER-SERVICE requirement set in `src/db/service-requirements.ts`;
 * the identity pair stays global and lives here.
 */
export const IDENTITY_REQUIRED_DOCUMENT_TYPES = ["national_card", "selfie"] as const;

export type IdentityState =
  | "approved"
  | "pending"
  | "rejected"
  | "suspended"
  | "expired"
  | "under_review"
  | "not_started"
  | "unknown";

/** Normalizes any profile verification_status into a strict identity state. */
export function deriveIdentityState(status: string | null | undefined): IdentityState {
  if (isIdentityApproved(status)) return "approved";
  switch (status) {
    case "pending":
      return "pending";
    case "rejected":
      return "rejected";
    case "suspended":
      return "suspended";
    case "expired":
      return "expired";
    case "under_review":
      return "under_review";
    case "not_started":
      return "not_started";
    default:
      return "unknown";
  }
}

/** True when the profile passes the identity entry gate. */
export function isIdentityApproved(status: string | null | undefined): boolean {
  return (IDENTITY_APPROVED_STATUSES as readonly string[]).includes(status ?? "");
}

/** Human-facing label and severity for the shared identity-state vocabulary. */
export function identityStateLabelFa(state: IdentityState): string {
  switch (state) {
    case "approved": return "تأیید شده";
    case "pending": return "در انتظار بررسی";
    case "under_review": return "در حال بررسی";
    case "rejected": return "رد شده";
    case "suspended": return "تعلیق شده";
    case "expired": return "منقضی شده";
    case "not_started": return "شروع نشده";
    default: return "نامشخص";
  }
}

export function identityStateBadgeVariant(state: IdentityState): "success" | "warning" | "danger" | "default" {
  if (state === "approved") return "success";
  if (state === "pending" || state === "under_review") return "warning";
  if (state === "rejected" || state === "suspended" || state === "expired") return "danger";
  return "default";
}
