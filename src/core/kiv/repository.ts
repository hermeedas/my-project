import { getKivPool, type KivDbClient } from "@/core/kiv/database";
import type { KivCaseStatus } from "./domain";
import { hashKivChallengeNonce, issueKivChallenge, type KivChallengeKind } from "./challenge";

export interface KivCaseSummary {
  id: string;
  status: KivCaseStatus;
  policyVersion: string;
  consentVersion: string;
  attemptNumber: number;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date | null;
}

function mapSummary(row: Record<string, unknown>): KivCaseSummary {
  return {
    id: String(row.id),
    status: row.status as KivCaseStatus,
    policyVersion: String(row.policy_version),
    consentVersion: String(row.consent_version),
    attemptNumber: Number(row.attempt_number),
    createdAt: row.created_at as Date,
    updatedAt: row.updated_at as Date,
    expiresAt: (row.expires_at as Date | null) ?? null,
  };
}

export type CreateKivCaseResult =
  | { kind: "created"; case: KivCaseSummary }
  | { kind: "active_case"; case: KivCaseSummary };

/**
 * Creates a case, its versioned consent record and its initial audit event in
 * one PostgreSQL transaction. The per-specialist advisory lock plus partial
 * unique index prevents concurrent submissions from creating parallel cases.
 */
export async function createKivCaseWithConsent(input: {
  specialistId: string;
  actorId: string;
  policyVersion: string;
  consentVersion: string;
}): Promise<CreateKivCaseResult> {
  const client: KivDbClient = await getKivPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [input.specialistId]);

    const active = await client.query(
      `SELECT id, status, policy_version, consent_version, attempt_number, created_at, updated_at, expires_at
       FROM kiv_cases
       WHERE specialist_id = $1
         AND status IN ('capture_pending','processing','review_required','retry_required')
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [input.specialistId]
    );

    if (active.rowCount) {
      await client.query("ROLLBACK");
      return { kind: "active_case", case: mapSummary(active.rows[0]) };
    }

    const inserted = await client.query(
      `INSERT INTO kiv_cases (specialist_id, status, policy_version, consent_version)
       VALUES ($1, 'capture_pending', $2, $3)
       RETURNING id, status, policy_version, consent_version, attempt_number, created_at, updated_at, expires_at`,
      [input.specialistId, input.policyVersion, input.consentVersion]
    );
    const caseRow = inserted.rows[0];

    await client.query(
      `INSERT INTO kiv_consents (case_id, specialist_id, policy_version, consent_version, purposes)
       VALUES ($1, $2, $3, $4, $5::text[])`,
      [
        caseRow.id,
        input.specialistId,
        input.policyVersion,
        input.consentVersion,
        [
          "identity_document_verification",
          "selfie_face_comparison_1_to_1",
          "liveness_and_fraud_prevention",
          "human_review_when_required",
        ],
      ]
    );

    await client.query(
      `INSERT INTO kiv_case_events
         (case_id, actor_id, actor_kind, event_type, from_status, to_status, reason_code)
       VALUES ($1, $2, 'specialist', 'case_created', NULL, 'capture_pending', 'explicit_consent')`,
      [caseRow.id, input.actorId]
    );

    await client.query("COMMIT");
    return { kind: "created", case: mapSummary(caseRow) };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type IssueKivChallengeResult =
  | { kind: "issued"; challenge: ReturnType<typeof issueKivChallenge> }
  | { kind: "not_found" | "case_not_ready" | "consent_missing" | "expired" };

/** Issue a one-use challenge only for an active, consented case. */
export async function issueKivChallengeForSpecialist(input: {
  caseId: string;
  specialistId: string;
  actorId: string;
  kind: KivChallengeKind;
}): Promise<IssueKivChallengeResult> {
  const client: KivDbClient = await getKivPool().connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT id, status, attempt_number, expires_at
       FROM kiv_cases
       WHERE id = $1 AND specialist_id = $2
       FOR UPDATE`,
      [input.caseId, input.specialistId]
    );
    if (!locked.rowCount) {
      await client.query("ROLLBACK");
      return { kind: "not_found" };
    }

    const row = locked.rows[0];
    const status = row.status as KivCaseStatus;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      if (["capture_pending", "processing", "review_required", "retry_required"].includes(status)) {
        await client.query("UPDATE kiv_cases SET status = 'expired' WHERE id = $1", [input.caseId]);
        await client.query(
          `INSERT INTO kiv_case_events (case_id, actor_kind, event_type, from_status, to_status, reason_code)
           VALUES ($1, 'system', 'case_expired', $2, 'expired', 'case_ttl_elapsed')`,
          [input.caseId, status]
        );
      }
      await client.query("COMMIT");
      return { kind: "expired" };
    }

    const consent = await client.query(
      `SELECT 1 FROM kiv_consents
       WHERE case_id = $1 AND specialist_id = $2 AND withdrawn_at IS NULL
       ORDER BY accepted_at DESC LIMIT 1`,
      [input.caseId, input.specialistId]
    );
    if (!consent.rowCount) {
      await client.query("ROLLBACK");
      return { kind: "consent_missing" };
    }

    if (status === "retry_required") {
      await client.query(
        `UPDATE kiv_cases
         SET status = 'capture_pending', attempt_number = attempt_number + 1
         WHERE id = $1`,
        [input.caseId]
      );
      await client.query(
        `INSERT INTO kiv_case_events (case_id, actor_id, actor_kind, event_type, from_status, to_status, reason_code)
         VALUES ($1, $2, 'specialist', 'retry_started', 'retry_required', 'capture_pending', 'new_capture_attempt')`,
        [input.caseId, input.actorId]
      );
    } else if (status !== "capture_pending") {
      await client.query("ROLLBACK");
      return { kind: "case_not_ready" };
    }

    // Superseded challenges are marked consumed before a replacement is issued.
    // This makes only one challenge of each kind usable at a time.
    await client.query(
      `UPDATE kiv_challenges SET consumed_at = now()
       WHERE case_id = $1 AND challenge_kind = $2 AND consumed_at IS NULL`,
      [input.caseId, input.kind]
    );

    const challenge = issueKivChallenge({
      kind: input.kind,
      attemptNumber: Number(row.attempt_number) + (status === "retry_required" ? 1 : 0),
    });
    await client.query(
      `INSERT INTO kiv_challenges
         (id, case_id, challenge_kind, nonce_sha256, challenge_payload, issued_at, expires_at, attempt_number)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
      [
        challenge.id,
        input.caseId,
        challenge.kind,
        challenge.nonceSha256,
        JSON.stringify({ actions: challenge.actions }),
        challenge.issuedAt,
        challenge.expiresAt,
        challenge.attemptNumber,
      ]
    );
    await client.query(
      `INSERT INTO kiv_case_events (case_id, actor_id, actor_kind, event_type, from_status, to_status, reason_code)
       VALUES ($1, $2, 'specialist', 'challenge_issued', 'capture_pending', 'capture_pending', $3)`,
      [input.caseId, input.actorId, input.kind]
    );

    await client.query("COMMIT");
    return { kind: "issued", challenge };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type WithdrawKivConsentResult =
  | { kind: "withdrawn"; status: KivCaseStatus }
  | { kind: "already_withdrawn" }
  | { kind: "not_found" };

/** Withdraw consent, cancel active work and enqueue retention cleanup atomically. */
export async function withdrawKivConsent(input: {
  caseId: string;
  specialistId: string;
  actorId: string;
}): Promise<WithdrawKivConsentResult> {
  const client: KivDbClient = await getKivPool().connect();
  try {
    await client.query("BEGIN");
    const caseResult = await client.query(
      `SELECT id, status FROM kiv_cases WHERE id = $1 AND specialist_id = $2 FOR UPDATE`,
      [input.caseId, input.specialistId]
    );
    if (!caseResult.rowCount) {
      await client.query("ROLLBACK");
      return { kind: "not_found" };
    }

    const consentResult = await client.query(
      `SELECT id FROM kiv_consents
       WHERE case_id = $1 AND specialist_id = $2 AND withdrawn_at IS NULL
       ORDER BY accepted_at DESC LIMIT 1 FOR UPDATE`,
      [input.caseId, input.specialistId]
    );
    if (!consentResult.rowCount) {
      await client.query("ROLLBACK");
      return { kind: "already_withdrawn" };
    }

    const consentId = String(consentResult.rows[0].id);
    const oldStatus = caseResult.rows[0].status as KivCaseStatus;
    const active = ["capture_pending", "processing", "review_required", "retry_required"].includes(oldStatus);
    const nextStatus: KivCaseStatus = active ? "cancelled" : oldStatus;

    await client.query("UPDATE kiv_consents SET withdrawn_at = now() WHERE id = $1", [consentId]);
    if (active) {
      await client.query("UPDATE kiv_cases SET status = 'cancelled' WHERE id = $1", [input.caseId]);
    }
    await client.query(
      `INSERT INTO kiv_case_events (case_id, actor_id, actor_kind, event_type, from_status, to_status, reason_code)
       VALUES ($1, $2, 'specialist', 'consent_withdrawn', $3, $4, 'user_withdrew_consent')`,
      [input.caseId, input.actorId, oldStatus, nextStatus]
    );
    await client.query(
      `INSERT INTO kiv_outbox (case_id, event_type, dedupe_key, payload)
       VALUES ($1, 'retention_delete_requested', $2, $3::jsonb)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [input.caseId, `kiv-consent-withdrawn:${consentId}`, JSON.stringify({ reasonCode: "consent_withdrawn" })]
    );

    await client.query("COMMIT");
    return { kind: "withdrawn", status: nextStatus };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export interface ConsumedKivChallenge {
  id: string;
  kind: KivChallengeKind;
  actions: string[];
  attemptNumber: number;
  expiresAt: Date;
}

/**
 * Atomically consumes a challenge once, only for its owning specialist and an
 * active capture case. This must run in the same transaction that enqueues the
 * future local processing job; callers must not expose it as a standalone API.
 */
export async function consumeKivChallenge(client: KivDbClient, input: {
  caseId: string;
  challengeId: string;
  specialistId: string;
  nonce: string;
}): Promise<ConsumedKivChallenge | null> {
  const nonceSha256 = hashKivChallengeNonce(input.nonce);
  if (!nonceSha256) return null;

  const result = await client.query(
    `UPDATE kiv_challenges AS challenge
     SET consumed_at = now()
     FROM kiv_cases AS case_record
     WHERE challenge.id = $1
       AND challenge.case_id = $2
       AND case_record.id = challenge.case_id
       AND case_record.specialist_id = $3
       AND case_record.status = 'capture_pending'
       AND challenge.nonce_sha256 = $4
       AND challenge.consumed_at IS NULL
       AND challenge.expires_at > now()
     RETURNING challenge.id, challenge.challenge_kind, challenge.challenge_payload,
               challenge.attempt_number, challenge.expires_at`,
    [input.challengeId, input.caseId, input.specialistId, nonceSha256]
  );
  if (!result.rowCount) return null;

  const row = result.rows[0];
  return {
    id: String(row.id),
    kind: row.challenge_kind as KivChallengeKind,
    actions: Array.isArray(row.challenge_payload?.actions) ? row.challenge_payload.actions : [],
    attemptNumber: Number(row.attempt_number),
    expiresAt: row.expires_at as Date,
  };
}

export type KivArtifactUploadEligibility = "eligible" | "not_found" | "case_not_ready" | "consent_missing" | "expired";

/** Cheap preflight before parsing/accepting a potentially large multipart body. */
export async function checkKivArtifactUploadEligibility(input: {
  caseId: string;
  specialistId: string;
}): Promise<KivArtifactUploadEligibility> {
  const result = await getKivPool().query(
    `SELECT c.status, c.expires_at,
            EXISTS (
              SELECT 1 FROM kiv_consents consent
              WHERE consent.case_id = c.id
                AND consent.specialist_id = c.specialist_id
                AND consent.withdrawn_at IS NULL
            ) AS has_consent
     FROM kiv_cases c
     WHERE c.id = $1 AND c.specialist_id = $2
     LIMIT 1`,
    [input.caseId, input.specialistId]
  );
  if (!result.rowCount) return "not_found";
  const row = result.rows[0];
  if (new Date(row.expires_at).getTime() <= Date.now()) return "expired";
  if (row.status !== "capture_pending") return "case_not_ready";
  if (row.has_consent !== true) return "consent_missing";
  return "eligible";
}

export type AttachKivArtifactResult =
  | { kind: "accepted"; artifactId: string; status: "capture_pending" | "processing"; processingQueued: boolean }
  | { kind: "not_found" | "case_not_ready" | "consent_missing" | "challenge_invalid" | "expired" };

/** Persist artifact metadata and enqueue processing only after the required set is complete. */
export async function attachKivArtifact(client: KivDbClient, input: {
  caseId: string;
  specialistId: string;
  actorId: string;
  artifactKind: "national_card_front" | "national_card_back" | "selfie" | "liveness_video" | "hand_challenge_video";
  objectKey: string;
  sha256: string;
  contentType: string;
  byteSize: number;
  encryptionKeyVersion: string;
  retentionPolicyVersion: string;
  retentionUntil: Date;
  challenge?: { id: string; nonce: string };
}): Promise<AttachKivArtifactResult> {
  const caseResult = await client.query(
    `SELECT id, status, attempt_number, expires_at
     FROM kiv_cases WHERE id = $1 AND specialist_id = $2 FOR UPDATE`,
    [input.caseId, input.specialistId]
  );
  if (!caseResult.rowCount) return { kind: "not_found" };

  const caseRow = caseResult.rows[0];
  const status = caseRow.status as KivCaseStatus;
  if (new Date(caseRow.expires_at).getTime() <= Date.now()) {
    if (["capture_pending", "processing", "review_required", "retry_required"].includes(status)) {
      await client.query("UPDATE kiv_cases SET status = 'expired' WHERE id = $1", [input.caseId]);
      await client.query(
        `INSERT INTO kiv_case_events (case_id, actor_kind, event_type, from_status, to_status, reason_code)
         VALUES ($1, 'system', 'case_expired', $2, 'expired', 'case_ttl_elapsed')`,
        [input.caseId, status]
      );
    }
    return { kind: "expired" };
  }
  if (status !== "capture_pending") return { kind: "case_not_ready" };

  const consent = await client.query(
    `SELECT 1 FROM kiv_consents WHERE case_id = $1 AND specialist_id = $2 AND withdrawn_at IS NULL LIMIT 1`,
    [input.caseId, input.specialistId]
  );
  if (!consent.rowCount) return { kind: "consent_missing" };

  const isVideo = input.artifactKind === "liveness_video" || input.artifactKind === "hand_challenge_video";
  if (isVideo !== Boolean(input.challenge)) return { kind: "challenge_invalid" };
  if (input.challenge) {
    const consumed = await consumeKivChallenge(client, {
      caseId: input.caseId,
      challengeId: input.challenge.id,
      specialistId: input.specialistId,
      nonce: input.challenge.nonce,
    });
    const expectedKind = input.artifactKind === "liveness_video" ? "liveness" : "hand_gesture";
    if (!consumed || consumed.kind !== expectedKind || consumed.attemptNumber !== Number(caseRow.attempt_number)) {
      return { kind: "challenge_invalid" };
    }
  }

  const inserted = await client.query(
    `INSERT INTO kiv_artifacts
       (case_id, artifact_kind, storage_backend, object_key, sha256, content_type, byte_size,
        attempt_number, encryption_key_version, retention_policy_version, retention_until)
     VALUES ($1, $2, 'karixo_private_object_store', $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      input.caseId,
      input.artifactKind,
      input.objectKey,
      input.sha256,
      input.contentType,
      input.byteSize,
      Number(caseRow.attempt_number),
      input.encryptionKeyVersion,
      input.retentionPolicyVersion,
      input.retentionUntil,
    ]
  );
  const artifactId = String(inserted.rows[0].id);
  await client.query(
    `INSERT INTO kiv_case_events (case_id, actor_id, actor_kind, event_type, from_status, to_status, reason_code)
     VALUES ($1, $2, 'specialist', 'artifact_received', 'capture_pending', 'capture_pending', $3)`,
    [input.caseId, input.actorId, input.artifactKind]
  );

  const required = ["national_card_front", "selfie", "liveness_video", "hand_challenge_video"];
  const completeness = await client.query(
    `SELECT count(DISTINCT artifact_kind)::int AS count
     FROM kiv_artifacts
     WHERE case_id = $1 AND attempt_number = $2 AND deleted_at IS NULL
       AND artifact_kind = ANY($3::text[])`,
    [input.caseId, Number(caseRow.attempt_number), required]
  );
  const processingQueued = Number(completeness.rows[0]?.count ?? 0) === required.length;
  let nextStatus: "capture_pending" | "processing" = "capture_pending";
  if (processingQueued) {
    await client.query("UPDATE kiv_cases SET status = 'processing' WHERE id = $1", [input.caseId]);
    await client.query(
      `INSERT INTO kiv_outbox (case_id, event_type, dedupe_key, payload)
       VALUES ($1, 'artifact_processing_requested', $2, $3::jsonb)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [input.caseId, `kiv-processing:${input.caseId}:${caseRow.attempt_number}`, JSON.stringify({ attemptNumber: Number(caseRow.attempt_number) })]
    );
    await client.query(
      `INSERT INTO kiv_case_events (case_id, actor_kind, event_type, from_status, to_status, reason_code)
       VALUES ($1, 'system', 'processing_queued', 'capture_pending', 'processing', 'required_artifacts_complete')`,
      [input.caseId]
    );
    nextStatus = "processing";
  }

  return { kind: "accepted", artifactId, status: nextStatus, processingQueued };
}

export async function getKivCaseForSpecialist(input: {
  caseId: string;
  specialistId: string;
}): Promise<KivCaseSummary | null> {
  const result = await getKivPool().query(
    `SELECT id, status, policy_version, consent_version, attempt_number, created_at, updated_at, expires_at
     FROM kiv_cases WHERE id = $1 AND specialist_id = $2 LIMIT 1`,
    [input.caseId, input.specialistId]
  );
  return result.rowCount ? mapSummary(result.rows[0]) : null;
}
