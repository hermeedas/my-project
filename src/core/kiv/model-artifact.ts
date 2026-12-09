import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type KivModelTask =
  | "ocr_fa"
  | "face_match_1_to_1"
  | "presentation_attack_detection"
  | "hand_gesture";

export interface KivLocalModelLock {
  task: KivModelTask;
  modelId: string;
  version: string;
  relativePath: string;
  sha256: string;
  license: {
    spdxId: string;
    reviewStatus: "pending" | "approved" | "rejected";
    evidenceReference: string;
  };
}

export type KivModelReadinessCode =
  | "LICENSE_NOT_APPROVED"
  | "INVALID_MODEL_LOCK"
  | "MODEL_ROOT_UNAVAILABLE"
  | "MODEL_PATH_OUTSIDE_ROOT"
  | "MODEL_NOT_REGULAR_FILE"
  | "MODEL_TOO_LARGE"
  | "MODEL_HASH_MISMATCH";

export class KivModelReadinessError extends Error {
  constructor(readonly code: KivModelReadinessCode, message: string) {
    super(message);
    this.name = "KivModelReadinessError";
  }
}

export interface VerifiedKivModel {
  task: KivModelTask;
  modelId: string;
  version: string;
  sha256: string;
  absolutePath: string;
  sizeBytes: number;
  spdxId: string;
}

const SHA256_HEX = /^[a-f0-9]{64}$/i;
const MAX_MODEL_SIZE_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Verify a pre-provisioned local model artifact. This function has no download
 * path: KIV workers must receive model files through the reviewed offline
 * supply-chain process, not by fetching URLs at runtime.
 */
export async function verifyKivLocalModel(
  lock: KivLocalModelLock,
  modelRoot: string
): Promise<VerifiedKivModel> {
  if (lock.license.reviewStatus !== "approved") {
    throw new KivModelReadinessError(
      "LICENSE_NOT_APPROVED",
      "KIV model license has not received the required legal review"
    );
  }

  if (
    !lock.modelId.trim() ||
    !lock.version.trim() ||
    !lock.license.spdxId.trim() ||
    !lock.license.evidenceReference.trim() ||
    !SHA256_HEX.test(lock.sha256) ||
    !lock.relativePath.trim() ||
    isAbsolute(lock.relativePath)
  ) {
    throw new KivModelReadinessError("INVALID_MODEL_LOCK", "KIV model lock is incomplete or invalid");
  }

  let root: string;
  try {
    root = await realpath(modelRoot);
  } catch {
    throw new KivModelReadinessError("MODEL_ROOT_UNAVAILABLE", "KIV local model directory is unavailable");
  }

  const requestedPath = resolve(root, lock.relativePath);
  const lexicalRelative = relative(root, requestedPath);
  if (
    lexicalRelative === ".." ||
    lexicalRelative.startsWith(`..${sep}`) ||
    isAbsolute(lexicalRelative)
  ) {
    throw new KivModelReadinessError("MODEL_PATH_OUTSIDE_ROOT", "KIV model path escapes its approved directory");
  }

  let absolutePath: string;
  let fileStat;
  try {
    absolutePath = await realpath(requestedPath);
    fileStat = await stat(absolutePath);
  } catch {
    throw new KivModelReadinessError("MODEL_NOT_REGULAR_FILE", "KIV model artifact is missing");
  }

  const resolvedRelative = relative(root, absolutePath);
  if (
    resolvedRelative === ".." ||
    resolvedRelative.startsWith(`..${sep}`) ||
    isAbsolute(resolvedRelative)
  ) {
    throw new KivModelReadinessError("MODEL_PATH_OUTSIDE_ROOT", "KIV model symlink escapes its approved directory");
  }
  if (!fileStat.isFile()) {
    throw new KivModelReadinessError("MODEL_NOT_REGULAR_FILE", "KIV model artifact is not a regular file");
  }
  if (fileStat.size <= 0 || fileStat.size > MAX_MODEL_SIZE_BYTES) {
    throw new KivModelReadinessError("MODEL_TOO_LARGE", "KIV model artifact size is outside the allowed range");
  }

  const hash = createHash("sha256");
  for await (const chunk of createReadStream(absolutePath)) hash.update(chunk);
  const actualSha256 = hash.digest("hex");
  if (actualSha256 !== lock.sha256.toLowerCase()) {
    throw new KivModelReadinessError("MODEL_HASH_MISMATCH", "KIV model artifact checksum does not match its lock");
  }

  return {
    task: lock.task,
    modelId: lock.modelId,
    version: lock.version,
    sha256: actualSha256,
    absolutePath,
    sizeBytes: fileStat.size,
    spdxId: lock.license.spdxId,
  };
}
