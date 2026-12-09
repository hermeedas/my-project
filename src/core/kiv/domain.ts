/**
 * KIV's application boundary. These rules deliberately keep model output out of
 * Karixo's existing identity gate: models may request a retry or human review,
 * but can never approve or reject a person.
 */

export const KIV_CASE_STATUSES = [
  "capture_pending",
  "processing",
  "review_required",
  "retry_required",
  "approved",
  "rejected",
  "cancelled",
  "expired",
] as const;

export type KivCaseStatus = (typeof KIV_CASE_STATUSES)[number];
export type KivAutomatedDisposition = "review_required" | "retry_required";
export type KivHumanDecision = "approve" | "reject" | "request_retry";

const TERMINAL = new Set<KivCaseStatus>(["approved", "rejected", "cancelled", "expired"]);

const TRANSITIONS: Readonly<Record<KivCaseStatus, readonly KivCaseStatus[]>> = {
  capture_pending: ["processing", "retry_required", "cancelled", "expired"],
  processing: ["review_required", "retry_required", "cancelled", "expired"],
  review_required: ["approved", "rejected", "retry_required", "cancelled", "expired"],
  retry_required: ["capture_pending", "cancelled", "expired"],
  approved: [],
  rejected: [],
  cancelled: [],
  expired: [],
};

export function isTerminalKivCaseStatus(status: KivCaseStatus): boolean {
  return TERMINAL.has(status);
}

export function canTransitionKivCase(from: KivCaseStatus, to: KivCaseStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertKivCaseTransition(from: KivCaseStatus, to: KivCaseStatus): void {
  if (!canTransitionKivCase(from, to)) {
    throw new Error(`Invalid KIV case transition: ${from} -> ${to}`);
  }
}

/**
 * Automated outputs are intentionally non-final. Even an apparently strong
 * result enters the human review queue; poor capture quality asks for a retry.
 * No face search or 1:N identity lookup is represented by this contract.
 */
export function dispositionForAutomatedRun(input: {
  captureQuality: "acceptable" | "unacceptable" | "unknown";
  engineFailed?: boolean;
}): KivAutomatedDisposition {
  if (input.captureQuality === "unacceptable" && !input.engineFailed) return "retry_required";
  return "review_required";
}

/** Translate a human action into a case state after required evidence checks. */
export function statusForHumanDecision(input: {
  decision: KivHumanDecision;
  actorId: string;
  rationaleCode: string;
  requiredArtifactsPresent: boolean;
}): KivCaseStatus {
  if (!input.actorId.trim()) throw new Error("A human reviewer is required");
  if (!input.rationaleCode.trim()) throw new Error("A rationale code is required");
  if (!input.requiredArtifactsPresent) throw new Error("Required evidence is missing");
  switch (input.decision) {
    case "approve":
      return "approved";
    case "reject":
      return "rejected";
    case "request_retry":
      return "retry_required";
  }
}

export const KIV_REQUIRED_CONSENT_PURPOSES = [
  "identity_document_verification",
  "selfie_face_comparison_1_to_1",
  "liveness_and_fraud_prevention",
  "human_review_when_required",
] as const;

export type KivConsentPurpose = (typeof KIV_REQUIRED_CONSENT_PURPOSES)[number];

export function isCompleteKivConsent(
  accepted: unknown,
  purposes: readonly string[] | null | undefined
): purposes is readonly KivConsentPurpose[] {
  if (accepted !== true || !Array.isArray(purposes)) return false;
  return KIV_REQUIRED_CONSENT_PURPOSES.every((purpose) => purposes.includes(purpose));
}
