import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

export type KivChallengeKind = "liveness" | "hand_gesture";
export type KivChallengeAction =
  | "turn_left"
  | "turn_right"
  | "blink"
  | "open_palm"
  | "closed_fist"
  | "two_fingers"
  | "thumbs_up";

const ACTIONS: Record<KivChallengeKind, readonly KivChallengeAction[]> = {
  liveness: ["turn_left", "turn_right", "blink"],
  hand_gesture: ["open_palm", "closed_fist", "two_fingers", "thumbs_up"],
};

export interface IssuedKivChallenge {
  id: string;
  kind: KivChallengeKind;
  /** Returned once to the capture client; only its SHA-256 digest is persisted. */
  nonce: string;
  nonceSha256: string;
  actions: KivChallengeAction[];
  issuedAt: Date;
  expiresAt: Date;
  attemptNumber: number;
}

function randomUniqueActions(kind: KivChallengeKind, count: number): KivChallengeAction[] {
  const pool = [...ACTIONS[kind]];
  const selected: KivChallengeAction[] = [];
  while (selected.length < count) {
    const index = randomInt(pool.length);
    selected.push(pool.splice(index, 1)[0]);
  }
  return selected;
}

/** Issue an unpredictable, short-lived, one-use challenge descriptor. */
export function issueKivChallenge(input: {
  kind: KivChallengeKind;
  attemptNumber: number;
  now?: Date;
  ttlSeconds?: number;
}): IssuedKivChallenge {
  if (!Number.isInteger(input.attemptNumber) || input.attemptNumber < 1) {
    throw new Error("Challenge attempt number must be a positive integer");
  }
  const ttlSeconds = input.ttlSeconds ?? 90;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 30 || ttlSeconds > 120) {
    throw new Error("Challenge lifetime must be between 30 and 120 seconds");
  }

  const issuedAt = input.now ? new Date(input.now) : new Date();
  if (!Number.isFinite(issuedAt.getTime())) throw new Error("Challenge issue time is invalid");
  const nonce = randomBytes(32).toString("base64url");
  return {
    id: randomUUID(),
    kind: input.kind,
    nonce,
    nonceSha256: createHash("sha256").update(nonce).digest("hex"),
    actions: randomUniqueActions(input.kind, 3),
    issuedAt,
    expiresAt: new Date(issuedAt.getTime() + ttlSeconds * 1000),
    attemptNumber: input.attemptNumber,
  };
}

/** Digest a presented challenge nonce before any database comparison. */
export function hashKivChallengeNonce(presentedNonce: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(presentedNonce)) return null;
  return createHash("sha256").update(presentedNonce).digest("hex");
}

/** Constant-time verifier for a presented challenge nonce. */
export function verifyKivChallengeNonce(presentedNonce: string, expectedSha256: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256)) return false;
  const digest = hashKivChallengeNonce(presentedNonce);
  if (!digest) return false;
  const actual = Buffer.from(digest, "hex");
  const expected = Buffer.from(expectedSha256, "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}
