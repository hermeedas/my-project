// ─── SERVICE QUALIFICATION ENGINE — THE SINGLE SHARED VERIFICATION LAYER ────
// Identity verification (specialist_profiles.verification_status) is the entry
// gate: "who you are". Service qualification (specialist_service_qualifications
// rows) is the atomic unit of "what you may do". This module is the ONLY place
// that:
//   1. derives identity state from a specialist profile,
//   2. computes the initial qualification for a (specialist, service) pair,
//   3. evaluates evidence for admin review (documented vs experiential),
//   4. decides offer/booking eligibility per service,
//   5. builds public-safe qualification summaries (no PII, no document URLs).
//
// Every consumer (offers, bookings, marketplace filters, search, profiles,
// admin, seed, tests) imports from here — duplicate verification logic is
// eliminated. All decisions are deterministic and server-authoritative; a
// client can never self-verify or forge a badge.

import {
  riskLabelFa,
  type ServiceRiskLevel,
  type ServiceRiskProfile,
} from "@/db/service-risk";

// ─── Identity ───────────────────────────────────────────────────────────────
// The identity vocabulary ("approved" AND the legacy "verified" spelling both
// mean identity-approved) is defined once, in the dependency-free leaf module
// `./identityStatus`, so client components can share it without pulling the
// taxonomy/risk classifier into the browser bundle. It is re-exported here
// because every existing consumer imports identity helpers from this module.

export {
  IDENTITY_APPROVED_STATUSES,
  deriveIdentityState,
  isIdentityApproved,
  type IdentityState,
} from "./identityStatus";

import {
  IDENTITY_APPROVED_STATUSES,
  deriveIdentityState,
  isIdentityApproved,
} from "./identityStatus";

export interface IdentityInput {
  verificationStatus: string | null | undefined;
  nationalCardApproved?: boolean;
  selfieApproved?: boolean;
  licenseOrCertificateApproved?: boolean;
}

export interface IdentityLevelInfo {
  level: "basic" | "verified" | "professional";
  label: string;
  progress: number;
  requirements: { label: string; done: boolean }[];
}

/**
 * Unified identity-level derivation (BASIC → VERIFIED → PROFESSIONAL).
 * Replaces the parallel implementation in app/api/_lib/specialist.ts and is
 * the only place that maps documents to an identity level.
 */
export function deriveIdentityLevel(input: IdentityInput): IdentityLevelInfo {
  const approved = isIdentityApproved(input.verificationStatus);
  const verified = approved && Boolean(input.nationalCardApproved) && Boolean(input.selfieApproved);
  const professional = verified && Boolean(input.licenseOrCertificateApproved);

  const requirements = [
    { label: "تایید هویت (کارت ملی)", done: Boolean(input.nationalCardApproved) },
    { label: "عکس سلفی تایید‌شده", done: Boolean(input.selfieApproved) },
    { label: "گواهینامه یا مجوز تایید‌شده", done: Boolean(input.licenseOrCertificateApproved) },
  ];

  if (professional) {
    return { level: "professional", label: "حرفه‌ای", progress: 100, requirements };
  }
  if (verified) {
    return { level: "verified", label: "تایید شده", progress: 66, requirements };
  }
  return { level: "basic", label: "پایه", progress: 33, requirements };
}

// ─── Service qualification ──────────────────────────────────────────────────

export type QualificationStatus = "pending" | "approved" | "rejected" | "suspended" | "review_required";
export type QualificationPath = "documented" | "experiential" | "legacy" | "auto";

/** Minimal shape of a specialist_service_qualifications row (DB-agnostic). */
export interface QualificationRowLike {
  status: QualificationStatus;
  path?: QualificationPath | null;
  expiresAt?: Date | string | null;
  evidenceSummary?: Record<string, unknown> | null;
}

export interface InitialQualification {
  status: QualificationStatus;
  path: QualificationPath;
  reasonFa: string;
}

/**
 * Computes the deterministic STARTING qualification for a (specialist, service)
 * pair. Used for fresh claims; legacy rows keep `review_required`/`legacy`
 * until admin review (never a random approve/reject).
 *
 *   LOW      identity-approved → approved (path auto); otherwise pending.
 *   MEDIUM   identity + evidence + admin review; never automatic.
 *   HIGH     identity + stronger evidence + admin review; never automatic.
 *   CRITICAL only an approved license qualifies; otherwise review_required
 *            with «نیاز به مجوز». Experiential can NEVER bypass the license.
 */
export function computeInitialQualification(opts: {
  identityApproved: boolean;
  risk: ServiceRiskProfile;
  licenseApproved?: boolean;
}): InitialQualification {
  const { risk } = opts;

  if (risk.requiresLicense) {
    if (opts.licenseApproved) {
      return {
        status: "approved",
        path: "documented",
        reasonFa: "مجوز قانونی معتبر تایید شده است",
      };
    }
    return {
      status: "review_required",
      path: "documented",
      reasonFa: "نیاز به مجوز — این خدمت فقط با مجوز قانونی معتبر قابل تایید است",
    };
  }

  if (risk.risk === "LOW") {
    if (opts.identityApproved) {
      return {
        status: "approved",
        path: "auto",
        reasonFa: "خدمت کم‌ریسک؛ با تایید هویت به‌صورت خودکار تایید شد",
      };
    }
    return {
      status: "pending",
      path: "auto",
      reasonFa: "در انتظار تایید هویت",
    };
  }

  if (!opts.identityApproved) {
    return {
      status: "pending",
      path: "documented",
      reasonFa: "در انتظار تایید هویت",
    };
  }

  return {
    status: "pending",
    path: "documented",
    reasonFa: "در انتظار بررسی مدارک و سابقه توسط تیم کاریکسو",
  };
}

// ─── Evidence model ─────────────────────────────────────────────────────────

export interface EvidenceSnapshot {
  /** Years of documented work history. */
  workHistoryYears: number;
  /** Number of portfolio items. */
  portfolioCount: number;
  /** Number of verifiable references. */
  referencesCount: number;
  /** Successful completed orders on the platform. */
  completedOrders: number;
  /** Current trust score (0..100). */
  trustScore: number;
  /** Open/resolved dispute count against the specialist. */
  disputeCount: number;
  /** Cancellations attributed to the specialist. */
  cancelledBySpecialist: number;
  /** Completion rate 0..1 (undefined = unknown). */
  completionRate?: number;
  /** Skills assessment / test score 0..1 (undefined = untested). */
  testScore?: number;
  /** Approved verification_documents types (license, certificate, portfolio…). */
  approvedDocTypes: string[];
}

export function buildEvidenceSnapshot(input: Partial<EvidenceSnapshot>): EvidenceSnapshot {
  return {
    workHistoryYears: input.workHistoryYears ?? 0,
    portfolioCount: input.portfolioCount ?? 0,
    referencesCount: input.referencesCount ?? 0,
    completedOrders: input.completedOrders ?? 0,
    trustScore: input.trustScore ?? 0,
    disputeCount: input.disputeCount ?? 0,
    cancelledBySpecialist: input.cancelledBySpecialist ?? 0,
    completionRate: input.completionRate,
    testScore: input.testScore,
    approvedDocTypes: input.approvedDocTypes ?? [],
  };
}

export interface ReviewVerdict {
  pass: boolean;
  status: QualificationStatus;
  path: QualificationPath;
  reasonFa: string;
  /** What is still missing, for the admin/specialist UI. */
  missing: string[];
}

const LICENSE_MISSING = ["پروانه کسب / مجوز قانونی معتبر"];

/**
 * Evidence-based review evaluation. Admin review routes, the seed refinement
 * and tests all use this — approval is deterministic, evidence-driven, and
 * never random. `path` is the route the specialist is claiming:
 *   documented    official documents / certificates / license
 *   experiential  work history, portfolio, references, order history
 * For CRITICAL services the experiential path is ALWAYS rejected: a license is
 * legally required and no amount of experience substitutes for it.
 */
export function evaluateQualificationReview(opts: {
  identityApproved: boolean;
  risk: ServiceRiskProfile;
  path: QualificationPath;
  evidence: EvidenceSnapshot;
  /**
   * Service scope covered by the specialist's approved license documents
   * (service slugs and/or category slugs). Empty = unscoped/legacy license
   * (scope unknown → treated as covering the reviewed service). When scopes
   * are known, a license for one service NEVER qualifies an unrelated one.
   */
  licenseScopes?: string[];
  /** Category slug of the service being reviewed (for scope matching). */
  serviceCategorySlug?: string;
}): ReviewVerdict {
  const { risk, path, evidence } = opts;

  if (!opts.identityApproved) {
    return {
      pass: false,
      status: "review_required",
      path,
      reasonFa: "هویت متخصص هنوز تایید نشده است",
      missing: ["تایید هویت"],
    };
  }

  // ── CRITICAL: license-only ─────────────────────────────────────────────
  if (risk.requiresLicense) {
    const hasLicense = evidence.approvedDocTypes.includes("license");
    if (hasLicense) {
      const scopes = opts.licenseScopes ?? [];
      const categorySlug = opts.serviceCategorySlug ?? risk.categorySlug;
      const inScope =
        scopes.length === 0 ||
        scopes.includes(risk.slug) ||
        scopes.includes(categorySlug);
      if (inScope) {
        return {
          pass: true,
          status: "approved",
          path: "documented",
          reasonFa: "مجوز قانونی معتبر تایید شده است",
          missing: [],
        };
      }
      return {
        pass: false,
        status: "review_required",
        path,
        reasonFa: "مجوز موجود برای این خدمت صادر نشده است — مجوز هر خدمت فقط برای همان حوزه معتبر است",
        missing: [`مجوز معتبر برای «${risk.name}»`],
      };
    }
    return {
      pass: false,
      status: "review_required",
      path,
      reasonFa: "نیاز به مجوز — تجربه و سابقه جایگزین مجوز قانونی نمی‌شود",
      missing: LICENSE_MISSING,
    };
  }

  // ── LOW: identity suffices ──────────────────────────────────────────────
  if (risk.risk === "LOW") {
    return {
      pass: true,
      status: "approved",
      path: "auto",
      reasonFa: "خدمت کم‌ریسک؛ با تایید هویت تایید شد",
      missing: [],
    };
  }

  // ── MEDIUM / HIGH ───────────────────────────────────────────────────────
  const hasReference = evidence.referencesCount >= 1;
  const hasWorkHistory = evidence.workHistoryYears >= 1;
  const hasPortfolio = evidence.portfolioCount >= 1;
  const hasOrders = evidence.completedOrders >= 1;
  const hasCert = evidence.approvedDocTypes.includes("certificate") || evidence.approvedDocTypes.includes("license");
  const cleanHistory = evidence.disputeCount === 0 && evidence.cancelledBySpecialist <= 1;

  if (path === "experiential") {
    if (!risk.allowExperiential) {
      return {
        pass: false,
        status: "review_required",
        path,
        reasonFa: "مسیر تجربه برای این سطح ریسک مجاز نیست",
        missing: ["مدارک حرفه‌ای"],
      };
    }
    const basicEvidence = hasWorkHistory || hasPortfolio || hasReference || hasOrders;
    if (risk.risk === "MEDIUM") {
      if (basicEvidence && cleanHistory) {
        return {
          pass: true,
          status: "approved",
          path: "experiential",
          reasonFa: "سابقه و تجربه کافی تایید شد",
          missing: [],
        };
      }
      return {
        pass: false,
        status: "review_required",
        path,
        reasonFa: "شواهد تجربه کافی نیست",
        missing: [
          "سابقه کاری یا نمونه‌کار",
          evidence.disputeCount > 0 || evidence.cancelledBySpecialist > 1 ? "بدون اختلاف/لغو مکرر" : "",
        ].filter(Boolean),
      };
    }
    // HIGH — stronger experiential bar: references + scale + trust + clean history
    const strongEvidence = evidence.workHistoryYears >= 2 || evidence.portfolioCount >= 3 || evidence.completedOrders >= 5;
    const trusted = evidence.trustScore >= 60;
    const reliable = evidence.completionRate === undefined || evidence.completionRate >= 0.8;
    if (hasReference && strongEvidence && trusted && reliable && cleanHistory) {
      return {
        pass: true,
        status: "approved",
        path: "experiential",
        reasonFa: "تجربه گسترده با معرف و سابقه قابل اتکا تایید شد",
        missing: [],
      };
    }
    return {
      pass: false,
      status: "review_required",
      path,
      reasonFa: "شواهد تجربه برای سطح ریسک زیاد کافی نیست",
      missing: [
        hasReference ? "" : "معرف یا مرجع قابل تماس",
        strongEvidence ? "" : "سابقه کاری ۲+ سال یا ۳+ نمونه‌کار یا ۵+ سفارش موفق",
        trusted ? "" : "امتیاز اعتماد ۶۰+",
        reliable ? "" : "نرخ تکمیل ۸۰٪+",
        cleanHistory ? "" : "بدون اختلاف/لغو مکرر",
      ].filter(Boolean),
    };
  }

  // ── documented path (MEDIUM / HIGH) ─────────────────────────────────────
  if (risk.risk === "MEDIUM") {
    if (hasCert || hasWorkHistory || hasPortfolio || hasReference) {
      return {
        pass: true,
        status: "approved",
        path: "documented",
        reasonFa: "مدارک و شواهد حرفه‌ای تایید شد",
        missing: [],
      };
    }
    return {
      pass: false,
      status: "review_required",
      path,
      reasonFa: "مدارک یا شواهد حرفه‌ای لازم است",
      missing: ["گواهینامه تاییدشده یا سابقه کاری / نمونه‌کار"],
    };
  }

  // HIGH — documented needs a real certificate AND depth
  if (hasCert && (evidence.workHistoryYears >= 2 || evidence.portfolioCount >= 3 || evidence.completedOrders >= 5)) {
    return {
      pass: true,
      status: "approved",
      path: "documented",
      reasonFa: "گواهینامه و سابقه حرفه‌ای تایید شد",
      missing: [],
    };
  }
  return {
    pass: false,
    status: "review_required",
    path,
    reasonFa: "شواهد مستند برای سطح ریسک زیاد کافی نیست",
    missing: [
      hasCert ? "" : "گواهینامه تخصصی تاییدشده",
      evidence.workHistoryYears >= 2 || evidence.portfolioCount >= 3 || evidence.completedOrders >= 5
        ? ""
        : "سابقه کاری ۲+ سال یا ۳+ نمونه‌کار یا ۵+ سفارش موفق",
    ].filter(Boolean),
  };
}

// ─── Eligibility (offers / bookings / enforcement) ──────────────────────────

export type EligibilityCode =
  | "OK"
  | "VERIFICATION_REQUIRED"
  | "QUALIFICATION_REQUIRED"
  | "LICENSE_REQUIRED"
  | "QUALIFICATION_SUSPENDED";

export interface Eligibility {
  allowed: boolean;
  code: EligibilityCode;
  messageFa: string;
}

/**
 * The single enforcement decision used by offers, bookings and any other
 * consumer: may this specialist transact on this service right now?
 * Server-authoritative — qualification comes from the DB row, never from the
 * client.
 */
export function getServiceEligibility(opts: {
  identityApproved: boolean;
  risk: ServiceRiskProfile;
  qualification: QualificationRowLike | null | undefined;
  now?: Date;
}): Eligibility {
  const { risk, qualification } = opts;
  const now = opts.now ?? new Date();

  if (!opts.identityApproved) {
    return {
      allowed: false,
      code: "VERIFICATION_REQUIRED",
      messageFa: "برای انجام این خدمت ابتدا باید هویت شما تایید شود",
    };
  }

  if (!qualification) {
    return risk.requiresLicense
      ? {
          allowed: false,
          code: "LICENSE_REQUIRED",
          messageFa: "برای این خدمت مجوز قانونی لازم است و هنوز تایید نشده است",
        }
      : {
          allowed: false,
          code: "QUALIFICATION_REQUIRED",
          messageFa: "تاییدیه این خدمت هنوز صادر نشده است",
        };
  }

  const expired = qualification.expiresAt ? new Date(qualification.expiresAt) <= now : false;

  if (qualification.status === "approved" && !expired) {
    return { allowed: true, code: "OK", messageFa: "تایید شده" };
  }

  if (qualification.status === "suspended") {
    return {
      allowed: false,
      code: "QUALIFICATION_SUSPENDED",
      messageFa: "تاییدیه این خدمت معلق شده است — با پشتیبانی کاریکسو تماس بگیرید",
    };
  }

  if (expired) {
    return risk.requiresLicense
      ? {
          allowed: false,
          code: "LICENSE_REQUIRED",
          messageFa: "اعتبار مجوز این خدمت به پایان رسیده است — مجوز جدید لازم است",
        }
      : {
          allowed: false,
          code: "QUALIFICATION_REQUIRED",
          messageFa: "اعتبار تاییدیه این خدمت به پایان رسیده است",
        };
  }

  if (risk.requiresLicense) {
    return {
      allowed: false,
      code: "LICENSE_REQUIRED",
      messageFa: "برای این خدمت مجوز قانونی لازم است و هنوز تایید نشده است",
    };
  }

  return {
    allowed: false,
    code: "QUALIFICATION_REQUIRED",
    messageFa: "تاییدیه این خدمت هنوز صادر نشده است",
  };
}

/** True when a qualification row currently allows transacting on the service. */
export function isQualificationApproved(row: QualificationRowLike | null | undefined, now?: Date): boolean {
  return getServiceEligibility({
    identityApproved: true,
    risk: { requiresLicense: false, risk: "LOW", allowExperiential: true } as ServiceRiskProfile,
    qualification: row,
    now,
  }).allowed;
}

// ─── Public-safe summaries (profile / search badges) ───────────────────────

export const QUALIFICATION_STATUS_LABEL_FA: Record<QualificationStatus, string> = {
  pending: "در انتظار بررسی",
  approved: "تایید شده",
  rejected: "رد شده",
  suspended: "معلق",
  review_required: "نیازمند بازبینی",
};

export const QUALIFICATION_PATH_LABEL_FA: Record<QualificationPath, string> = {
  documented: "مدارک حرفه‌ای تایید‌شده",
  experiential: "سابقه و تجربه تایید‌شده",
  legacy: "در حال بازبینی",
  auto: "تایید خودکار سطح پایه",
};

export function qualificationStatusLabelFa(status: QualificationStatus): string {
  return QUALIFICATION_STATUS_LABEL_FA[status] ?? status;
}

export function qualificationPathLabelFa(path: QualificationPath): string {
  return QUALIFICATION_PATH_LABEL_FA[path] ?? path;
}

export interface PublicQualificationSummary {
  serviceSlug: string;
  serviceName: string;
  risk: ServiceRiskLevel;
  riskLabelFa: string;
  qualified: boolean;
  status: QualificationStatus | "missing";
  path?: QualificationPath;
  /** Public-safe, server-derived badges — never document URLs or PII. */
  badges: string[];
  evidenceHints: string[];
  needsReview: boolean;
}

/**
 * Builds the public-safe summary shown on profiles/search. Exposes status and
 * badges only — identity documents, document numbers and private files are
 * never included.
 */
export function buildPublicQualificationSummary(opts: {
  serviceSlug: string;
  serviceName: string;
  risk: ServiceRiskProfile;
  identityApproved: boolean;
  qualification: QualificationRowLike | null | undefined;
  now?: Date;
}): PublicQualificationSummary {
  const { risk, qualification } = opts;
  const now = opts.now ?? new Date();
  const eligibility = getServiceEligibility({
    identityApproved: opts.identityApproved,
    risk,
    qualification,
    now,
  });

  const badges: string[] = [];
  if (opts.identityApproved) badges.push("هویت تایید شده");
  if (eligibility.allowed) {
    const path = qualification?.path;
    if (path === "documented") badges.push("مدارک حرفه‌ای تایید شده");
    else if (path === "experiential") badges.push("تجربه حرفه‌ای تایید شده");
    else if (path === "auto") badges.push("تایید سطح پایه");
    else badges.push("تایید شده");
  } else if (risk.requiresLicense) {
    badges.push("نیاز به مجوز");
  } else {
    badges.push("نیازمند تایید");
  }

  return {
    serviceSlug: opts.serviceSlug,
    serviceName: opts.serviceName,
    risk: risk.risk,
    riskLabelFa: riskLabelFa(risk.risk),
    qualified: eligibility.allowed,
    status: qualification ? qualification.status : "missing",
    path: qualification?.path ?? undefined,
    badges,
    evidenceHints: risk.evidenceHints,
    needsReview: !eligibility.allowed,
  };
}
