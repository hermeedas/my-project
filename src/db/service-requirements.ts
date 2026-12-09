// ─── SERVICE REQUIREMENTS — the ONE structured requirement registry ─────────
// "What must this specialist provide?" used to be five hard-coded copies of the
// same list, in three different shapes:
//
//   • `specialist/verification/page.tsx`  DOC_DEFS      (4 entries + labels +
//                                                        descriptions + icons +
//                                                        required flags)
//   • `api/specialists/me/documents`      ALLOWED_TYPES (4 bare strings)
//   • both admin review routes            REQUIRED_DOCS (2 bare strings) — now
//                                                        unified in identityReview
//   • `db/seed.ts`                        system setting (a third copy of the 2)
//   • `admin/specialists/page.tsx` + `specialist/profile/page.tsx`
//                                         DOC_LABELS    (two more label maps,
//                                                        already diverging:
//                                                        «سلفی با کارت ملی» vs
//                                                        «عکس سلفی با کارت ملی»)
//
// Every one of them was GLOBAL: a CRITICAL licensed medical service and a LOW
// cleaning service presented the identical 4-slot form. The only per-service
// signal was `service-risk.ts → evidenceHints`, a flat array of Persian prose —
// not machine-checkable, so no "3 of 4 prerequisites complete" surface was
// possible and no capability could report WHY it was locked.
//
// This module is the single source. It is:
//   • structured — every requirement carries a machine-checkable `satisfiesWhen`
//     descriptor, so a resolver can compute done/not-done without parsing prose,
//   • per-service — derived from the canonical taxonomy + the existing risk
//     classifier, never a new service list,
//   • pure and dependency-free of the DB layer, so the verification UI, the
//     upload endpoint, the admin review queue and the (Phase 2) capability
//     registry all read the same descriptors.
//
// The Persian hint text is taken FROM `service-risk.ts → evidenceHints`, so the
// prose the specialist reads and the structure the server checks cannot drift.

import { IDENTITY_REQUIRED_DOCUMENT_TYPES } from "@/core/trust/identityStatus";
import { getServiceRiskProfile, type ServiceRiskLevel, type ServiceRiskProfile } from "./service-risk";
import { serviceSlugFromId } from "./service-ids";

// ── Document vocabulary ─────────────────────────────────────────────────────

/**
 * Every document type the platform accepts. This is the union behind the
 * `verification_documents.document_type` CHECK constraint added in migration
 * 0032 — the column stays `varchar(50)`, but junk types are now rejected at the
 * database instead of silently accumulating.
 *
 * The schema comment used to advertise `business` and `portfolio` types that NO
 * route accepted, so uploads of them were impossible while the comment implied
 * otherwise. They are deliberately absent here; add them to this array (and the
 * constraint) before any route accepts them.
 */
export const DOCUMENT_TYPES = ["national_card", "selfie", "license", "certificate"] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Persian label — replaces the two diverging DOC_LABELS maps. */
export const DOCUMENT_LABEL_FA: Record<DocumentType, string> = {
  national_card: "کارت ملی هوشمند",
  selfie: "عکس سلفی با کارت ملی",
  license: "پروانه کسب یا مجوز صنفی",
  certificate: "گواهینامه فنی و حرفه‌ای",
};

/** Persian upload guidance — replaces DOC_DEFS' `description` field. */
export const DOCUMENT_DESCRIPTION_FA: Record<DocumentType, string> = {
  national_card: "تصویر واضح از رو و پشت کارت ملی",
  selfie: "عکس شفاف چهره در کنار کارت ملی جهت احراز چهره",
  license: "پروانه کسب معتبر یا معرفی‌نامه از اتحادیه صنفی",
  certificate: "مدارک تخصصی، دوره‌های مهارتی و تقدیرنامه‌ها",
};

/** Lucide icon name per document type (the UI maps it to a component). */
export const DOCUMENT_ICON: Record<DocumentType, "file-text" | "camera" | "award"> = {
  national_card: "file-text",
  selfie: "camera",
  license: "award",
  certificate: "award",
};

export function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === "string" && (DOCUMENT_TYPES as readonly string[]).includes(value);
}

// ── Requirement descriptors ─────────────────────────────────────────────────

export type RequirementKind =
  | "identity_doc"
  | "professional_doc"
  | "license"
  | "evidence"
  | "profile_field"
  | "history";

/**
 * Machine-checkable satisfaction condition. A resolver evaluates this against a
 * snapshot of server-side state; it is never evaluated from client input.
 */
export type SatisfiesWhen =
  | { type: "document_approved"; documentType: DocumentType }
  | { type: "any_document_approved"; documentTypes: DocumentType[] }
  | { type: "identity_approved" }
  | { type: "qualification_approved" }
  | {
      type: "profile_field_present";
      field: "avatar" | "bio" | "skills" | "portfolio" | "pricing" | "workHours";
    }
  | { type: "history"; minYears?: number; minReferences?: number; minCompletedOrders?: number };

export interface Requirement {
  /** Stable machine key — the capability layer addresses prerequisites by this. */
  key: string;
  labelFa: string;
  kind: RequirementKind;
  /** The document this requirement is satisfied by, when it is document-based. */
  documentType: DocumentType | null;
  /** False = optional, but still shown (the conversion surface lists it). */
  required: boolean;
  satisfiesWhen: SatisfiesWhen;
  /** Persian hint — sourced from the risk classifier, never re-written here. */
  evidenceHintFa: string | null;
  /** Service slug this requirement came from, or null for global identity ones. */
  serviceSlug: string | null;
}

/** Everything a resolver needs to evaluate `satisfiesWhen`. Server-derived. */
export interface RequirementSnapshot {
  identityApproved: boolean;
  /** document_type → latest status. */
  documentsByType: Record<string, string>;
  qualificationStatus?: string | null;
  profileFields: {
    avatar?: boolean;
    bio?: boolean;
    skills?: boolean;
    portfolio?: boolean;
    pricing?: boolean;
    workHours?: boolean;
  };
  history?: {
    workHistoryYears?: number;
    referencesCount?: number;
    completedOrders?: number;
  };
}

/**
 * Pure evaluation of one requirement against a snapshot. Total: never throws.
 *
 * Every field is read defensively. The snapshot is assembled from DB rows by the
 * capability resolvers, and a specialist with no documents at all — the exact
 * state this module exists to explain — must evaluate to "nothing satisfied",
 * not to a TypeError. A missing map is treated as an empty one, which fails
 * CLOSED: the requirement reports unsatisfied rather than satisfied.
 */
export function isRequirementSatisfied(
  req: Requirement,
  snap: Partial<RequirementSnapshot> | null | undefined
): boolean {
  const w = req?.satisfiesWhen;
  if (!w) return false;
  const docs = snap?.documentsByType ?? {};
  switch (w.type) {
    case "document_approved":
      return docs[w.documentType] === "approved";
    case "any_document_approved":
      return (w.documentTypes ?? []).some((t) => docs[t] === "approved");
    case "identity_approved":
      return snap?.identityApproved === true;
    case "qualification_approved":
      return snap?.qualificationStatus === "approved";
    case "profile_field_present":
      return snap?.profileFields?.[w.field] === true;
    case "history": {
      const h = snap?.history ?? {};
      if (w.minYears !== undefined && Number(h.workHistoryYears ?? 0) < w.minYears) return false;
      if (w.minReferences !== undefined && Number(h.referencesCount ?? 0) < w.minReferences) return false;
      if (
        w.minCompletedOrders !== undefined &&
        Number(h.completedOrders ?? 0) < w.minCompletedOrders
      )
        return false;
      return true;
    }
    default:
      return false;
  }
}

/** Progress summary for the "X of Y prerequisites complete" surface. */
export interface RequirementProgress {
  total: number;
  required: number;
  satisfied: number;
  requiredSatisfied: number;
  /** 0–100, measured against REQUIRED items only (optional ones never block). */
  percent: number;
  items: { requirement: Requirement; done: boolean }[];
  missing: Requirement[];
}

export function evaluateRequirements(
  requirements: Requirement[],
  snap: Partial<RequirementSnapshot> | null | undefined
): RequirementProgress {
  const items = (requirements ?? []).map((requirement) => ({
    requirement,
    done: isRequirementSatisfied(requirement, snap),
  }));
  const requiredItems = items.filter((i) => i.requirement.required);
  const satisfied = items.filter((i) => i.done).length;
  const requiredSatisfied = requiredItems.filter((i) => i.done).length;
  return {
    total: items.length,
    required: requiredItems.length,
    satisfied,
    requiredSatisfied,
    percent:
      requiredItems.length === 0
        ? 100
        : Math.round((requiredSatisfied / requiredItems.length) * 100),
    items,
    missing: items.filter((i) => !i.done).map((i) => i.requirement),
  };
}

// ── Requirement derivation ──────────────────────────────────────────────────

function docRequirement(
  documentType: DocumentType,
  kind: RequirementKind,
  required: boolean,
  serviceSlug: string | null = null
): Requirement {
  return {
    key: `doc:${documentType}`,
    labelFa: DOCUMENT_LABEL_FA[documentType],
    kind,
    documentType,
    required,
    satisfiesWhen: { type: "document_approved", documentType },
    evidenceHintFa: null,
    serviceSlug,
  };
}

/**
 * The GLOBAL identity requirements — the same for every specialist and every
 * service, because identity is "who you are", not "what you may do".
 *
 * Exactly mirrors the old `DOC_DEFS` list (2 required + 2 optional) so the
 * verification page renders the same four slots it always did.
 */
export function getIdentityRequirements(): Requirement[] {
  return [
    ...IDENTITY_REQUIRED_DOCUMENT_TYPES.map((t) =>
      docRequirement(t as DocumentType, "identity_doc", true)
    ),
    docRequirement("license", "professional_doc", false),
    docRequirement("certificate", "professional_doc", false),
  ];
}

/** Risk-tier evidence requirements, mirroring `service-risk.ts → evidenceHints`. */
function evidenceRequirements(
  risk: ServiceRiskLevel,
  requiresLicense: boolean,
  hints: string[],
  serviceSlug: string
): Requirement[] {
  const out: Requirement[] = [];
  const hint = (i: number) => hints[i] ?? null;

  if (requiresLicense) {
    // A licensed activity is NEVER satisfied by experiential evidence — the
    // engine already enforces that; this makes it visible as a prerequisite.
    out.push({
      key: `license:${serviceSlug}`,
      labelFa: "پروانه کسب / مجوز قانونی معتبر",
      kind: "license",
      documentType: "license",
      required: true,
      satisfiesWhen: { type: "document_approved", documentType: "license" },
      evidenceHintFa: hint(0),
      serviceSlug,
    });
    out.push({
      key: `certificates:${serviceSlug}`,
      labelFa: "گواهینامه‌های تخصصی مرتبط",
      kind: "professional_doc",
      documentType: "certificate",
      required: false,
      satisfiesWhen: { type: "document_approved", documentType: "certificate" },
      evidenceHintFa: hint(1),
      serviceSlug,
    });
    return out;
  }

  if (risk === "HIGH") {
    out.push(
      {
        key: `history:${serviceSlug}`,
        labelFa: "سابقه کاری مستند",
        kind: "history",
        documentType: null,
        required: true,
        satisfiesWhen: { type: "history", minYears: 2 },
        evidenceHintFa: hint(0),
        serviceSlug,
      },
      {
        key: `portfolio:${serviceSlug}`,
        labelFa: "نمونه‌کار مرتبط",
        kind: "evidence",
        documentType: null,
        required: false,
        satisfiesWhen: { type: "profile_field_present", field: "portfolio" },
        evidenceHintFa: hint(1),
        serviceSlug,
      },
      {
        key: `references:${serviceSlug}`,
        labelFa: "معرف یا مرجع قابل تماس",
        kind: "evidence",
        documentType: null,
        required: false,
        satisfiesWhen: { type: "history", minReferences: 1 },
        evidenceHintFa: hint(2),
        serviceSlug,
      },
      {
        key: `certificate:${serviceSlug}`,
        labelFa: "گواهینامه تخصصی (اختیاری)",
        kind: "professional_doc",
        documentType: "certificate",
        required: false,
        satisfiesWhen: { type: "document_approved", documentType: "certificate" },
        evidenceHintFa: hint(3),
        serviceSlug,
      }
    );
    return out;
  }

  if (risk === "MEDIUM") {
    out.push(
      {
        key: `history:${serviceSlug}`,
        labelFa: "سابقه کاری",
        kind: "history",
        documentType: null,
        required: true,
        satisfiesWhen: { type: "history", minYears: 1 },
        evidenceHintFa: hint(0),
        serviceSlug,
      },
      {
        key: `portfolio-or-reference:${serviceSlug}`,
        labelFa: "نمونه‌کار یا معرف",
        kind: "evidence",
        documentType: null,
        required: false,
        satisfiesWhen: { type: "history", minReferences: 1 },
        evidenceHintFa: hint(1),
        serviceSlug,
      }
    );
    return out;
  }

  // LOW: identity alone qualifies — the engine auto-approves these claims.
  return out;
}

/**
 * Everything a specialist must satisfy for ONE service: the global identity
 * gate plus the risk-derived evidence set.
 *
 * @param slugOrServiceId taxonomy slug (`ac-repair`) or service id (`svc_ac_repair`)
 * @returns `null` for a slug the canonical taxonomy does not contain — callers
 *   must fail closed rather than present an empty requirement list.
 */
// NOTE (runtime authority): runtime decision paths must call
// getServiceRequirementsWithRisk() with the DB-resolved profile (override →
// seeded rule → fail closed). This seeded-lookup entry point remains for the
// seed-time derivation and for shape tests; it is not consulted by any
// runtime gate.
export function getServiceRequirements(slugOrServiceId: string | null | undefined): Requirement[] | null {
  if (!slugOrServiceId) return null;
  const slug = serviceSlugFromId(slugOrServiceId) ?? slugOrServiceId;
  const risk = getServiceRiskProfile(slug);
  if (!risk) return null;
  return [
    ...getIdentityRequirements().map((r) => ({ ...r, serviceSlug: slug })),
    ...evidenceRequirements(risk.risk, risk.requiresLicense, risk.evidenceHints, slug),
  ];
}

/**
 * Same as {@link getServiceRequirements} but with the risk profile supplied by
 * the caller (an admin-decided override for a DB-created service) instead of
 * the seeded taxonomy classifier. The admin tier is authoritative; the
 * requirement SHAPE follows the same deterministic template per tier.
 */
export function getServiceRequirementsWithRisk(
  slugOrServiceId: string,
  risk: ServiceRiskProfile
): Requirement[] {
  const slug = serviceSlugFromId(slugOrServiceId) ?? slugOrServiceId;
  return [
    ...getIdentityRequirements().map((r) => ({ ...r, serviceSlug: slug })),
    ...evidenceRequirements(risk.risk, risk.requiresLicense, risk.evidenceHints, slug),
  ];
}

/** The required subset only — what actually blocks the specialist. */
export function getRequiredServiceRequirements(
  slugOrServiceId: string | null | undefined
): Requirement[] | null {
  const all = getServiceRequirements(slugOrServiceId);
  // NULL, not []: an empty list means "no prerequisites, everything unlocked",
  // which for a service the platform cannot classify would be a fail-OPEN
  // default. Callers must distinguish "nothing is required" from "unknown".
  return all === null ? null : all.filter((r) => r.required);
}

/**
 * The upload endpoint's accepted types. One definition, so the form the
 * specialist sees and the validation the server applies can never diverge.
 */
export const ALLOWED_DOCUMENT_TYPES: readonly DocumentType[] = DOCUMENT_TYPES;
