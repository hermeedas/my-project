// ─── VERIFICATION POLICY — server-side resolution for the existing form ─────
// This module does NOT reclassify services and does NOT define new requirements.
// It uses the two existing authorities:
//   • `@/db/service-risk`          — per-service risk + license flag
//   • `@/db/service-requirements`  — per-service Requirement[] and identity set
//
// The verification page is the one surface that used to hard-code the global
// identity list. This resolver turns the specialist's claimed services into the
// resolved policy that page renders: effective risk summary, the union of
// real per-service requirements, the upload-card document set (deduplicated by
// document type for display only), and the non-document service-specific
// evidence items. The React page must never re-derive risk or requiredness.
//
// Security contract: every input here is server-derived (session-owned rows).
// The resolver is pure — the API route owns the DB queries and passes the
// snapshot; the client cannot influence any field by uploading a body value.

import {
  DOCUMENT_DESCRIPTION_FA,
  DOCUMENT_TYPES,
  getIdentityRequirements,
  isRequirementSatisfied,
  type DocumentType,
  type Requirement,
  type RequirementKind,
  type RequirementSnapshot,
} from "@/db/service-requirements";
import {
  riskRank,
  riskLabelFa,
  type ServiceRiskLevel,
} from "@/db/service-risk";

// ─── Input ──────────────────────────────────────────────────────────────────

/** One claimed service, already joined from DB by the caller. */
export interface VerificationPolicyServiceInput {
  serviceId: string;
  serviceSlug: string;
  serviceName: string;
  categoryName: string | null;
  /** Null means the canonical taxonomy cannot classify it (fail-closed note). */
  risk: ServiceRiskLevel | null;
  requiresLicense: boolean;
  /** Derived by the caller from the DB-resolved risk profile (empty/[] for unknown). */
  requirements: Requirement[];
}

/** The data requirement evaluation needs. Server-derived, never client input. */
export type VerificationPolicySnapshot = Partial<RequirementSnapshot>;

// ─── Output ─────────────────────────────────────────────────────────────────

export interface VerificationPolicyService {
  serviceId: string;
  serviceSlug: string;
  serviceName: string;
  categoryName: string | null;
  risk: ServiceRiskLevel | null;
  riskLabelFa: string | null;
  requiresLicense: boolean;
  /** True when the taxonomy cannot resolve this claimed service. */
  needsSupport: boolean;
}

export interface VerificationPolicyRequirement {
  key: string;
  labelFa: string;
  descriptionFa: string;
  documentType: DocumentType | null;
  kind: RequirementKind;
  required: boolean;
  done: boolean;
  evidenceHintFa: string | null;
  /** null for shared identity requirements, slug for per-service evidence. */
  serviceSlug: string | null;
  serviceName: string | null;
}

/** A document upload-card requirement — always backed by a concrete doc type. */
export type VerificationPolicyDocumentRequirement = VerificationPolicyRequirement & {
  documentType: DocumentType;
};

export interface VerificationPolicySummary {
  total: number;
  required: number;
  satisfied: number;
  requiredSatisfied: number;
  percent: number;
}

export interface VerificationPolicy {
  effectiveRisk: ServiceRiskLevel | null;
  effectiveRiskLabelFa: string | null;
  hasCritical: boolean;
  requiresLicense: boolean;
  /** True when a claimed service is outside the canonical taxonomy. */
  needsSupport: boolean;
  services: VerificationPolicyService[];
  /** Full union of the selected services' requirements (authoritative). */
  requirements: VerificationPolicyRequirement[];
  /**
   * The upload cards the verification form renders. Deduplicated by document
   * type for display only: one approved licence satisfies every service that
   * needs one, but the union above still keeps the per-service evidence keys.
   */
  documentRequirements: VerificationPolicyDocumentRequirement[];
  /** Non-document, per-service evidence (history / reference / portfolio). */
  evidenceRequirements: VerificationPolicyRequirement[];
  documentSummary: VerificationPolicySummary;
  evidenceSummary: VerificationPolicySummary;
  identityApproved: boolean;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Identity doc keys are the same entity for every specialist and every service
 * (`doc:national_card`, `doc:selfie`, `doc:license`, `doc:certificate`). The
 * union must keep ONE shared card; per-service evidence keys such as
 * `license:<slug>` and `history:<slug>` stay service-specific.
 */
function isSharedIdentityKey(key: string): boolean {
  return key.startsWith("doc:");
}

function toPolicyRequirement(
  req: Requirement,
  serviceName: string | null,
  done: boolean
): VerificationPolicyRequirement {
  const documentType = req.documentType;
  return {
    key: req.key,
    labelFa: req.labelFa,
    descriptionFa: documentType ? DOCUMENT_DESCRIPTION_FA[documentType] : "",
    documentType,
    kind: req.kind,
    required: req.required,
    done,
    evidenceHintFa: req.evidenceHintFa,
    serviceSlug: isSharedIdentityKey(req.key) ? null : req.serviceSlug,
    serviceName: isSharedIdentityKey(req.key) ? null : serviceName,
  };
}

function summaryOf(items: VerificationPolicyRequirement[]): VerificationPolicySummary {
  const required = items.filter((i) => i.required);
  const requiredSatisfied = required.filter((i) => i.done).length;
  return {
    total: items.length,
    required: required.length,
    satisfied: items.filter((i) => i.done).length,
    requiredSatisfied,
    percent: required.length === 0 ? 100 : Math.round((requiredSatisfied / required.length) * 100),
  };
}

// ─── Resolver ───────────────────────────────────────────────────────────────

/**
 * Resolve the verification policy for one specialist's claimed services.
 *
 * Requirements continue to come from `serviceRequirements` (the existing
 * registry). The effective risk is only a summary; it never replaces the
 * per-service requirement list, and it never invents a fixed "HIGH form".
 */
export function resolveVerificationPolicy(
  serviceInputs: VerificationPolicyServiceInput[],
  snapshot: VerificationPolicySnapshot
): VerificationPolicy {
  // Deterministic service order: the same DB rows always produce the same UI.
  const services = [...serviceInputs].sort((a, b) => a.serviceId.localeCompare(b.serviceId));

  // ── Full union, preserving shared identity and per-service evidence ──────
  const byKey = new Map<string, VerificationPolicyRequirement>();
  const merge = (requirement: VerificationPolicyRequirement) => {
    const seed = requirement.key;
    const existing = byKey.get(seed);
    if (!existing) {
      byKey.set(seed, requirement);
      return;
    }
    // Merge `required` (any service that requires it makes it required) but
    // never change the authoritative label / description / satisfaction rule.
    if (requirement.required && !existing.required) {
      byKey.set(seed, { ...existing, required: true });
    }
  };

  // Identity is the global gate: it is required even before any service is
  // claimed, and it stays one shared card across every selected service.
  for (const requirement of getIdentityRequirements()) {
    merge(toPolicyRequirement(requirement, null, isRequirementSatisfied(requirement, snapshot)));
  }

  for (const service of services) {
    for (const requirement of service.requirements) {
      merge(
        toPolicyRequirement(
          requirement,
          service.serviceName,
          isRequirementSatisfied(requirement, snapshot)
        )
      );
    }
  }

  const requirements = [...byKey.values()];

  // ── Upload-card document requirements (display dedupe by document type) ──
  const docByType = new Map<DocumentType, VerificationPolicyDocumentRequirement>();
  for (const requirement of requirements) {
    if (!requirement.documentType) continue;
    const existing = docByType.get(requirement.documentType);
    if (!existing) {
      docByType.set(requirement.documentType, {
        ...requirement,
        documentType: requirement.documentType,
        serviceSlug: null,
        serviceName: null,
      });
    } else if (requirement.required && !existing.required) {
      docByType.set(requirement.documentType, { ...existing, required: true });
    }
  }
  const documentRequirements = DOCUMENT_TYPES.filter((type) => docByType.has(type)).map(
    (type) => docByType.get(type)!
  );

  const evidenceRequirements = requirements.filter((r) => r.documentType === null);

  // ── Effective risk summary (never the source of the requirement set) ─────
  let effectiveRisk: ServiceRiskLevel | null = null;
  for (const service of services) {
    if (!service.risk) continue;
    if (effectiveRisk === null || riskRank(service.risk) > riskRank(effectiveRisk)) {
      effectiveRisk = service.risk;
    }
  }

  const identityApproved = snapshot.identityApproved === true;

  return {
    effectiveRisk,
    effectiveRiskLabelFa: effectiveRisk ? riskLabelFa(effectiveRisk) : null,
    hasCritical: services.some((s) => s.risk === "CRITICAL"),
    requiresLicense: services.some((s) => s.requiresLicense),
    needsSupport: services.some((s) => s.risk === null),
    services: services.map((service) => ({
      serviceId: service.serviceId,
      serviceSlug: service.serviceSlug,
      serviceName: service.serviceName,
      categoryName: service.categoryName,
      risk: service.risk,
      riskLabelFa: service.risk ? riskLabelFa(service.risk) : null,
      requiresLicense: service.requiresLicense,
      needsSupport: service.risk === null,
    })),
    requirements,
    documentRequirements,
    evidenceRequirements,
    documentSummary: summaryOf(documentRequirements),
    evidenceSummary: summaryOf(evidenceRequirements),
    identityApproved,
  };
}
