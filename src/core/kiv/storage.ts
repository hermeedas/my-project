import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { chmod, mkdir, open, realpath, rename, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { MAX_UPLOAD_BYTES } from "@/services/storage/file-limits";

export type KivArtifactKind =
  | "national_card_front"
  | "national_card_back"
  | "selfie"
  | "liveness_video"
  | "hand_challenge_video";

export interface KivKeyring {
  activeVersion: string;
  keys: ReadonlyMap<string, Buffer>;
}

export interface KivLocalStorageConfig {
  root: string;
  keyring: KivKeyring;
}

export interface StoredKivArtifact {
  objectKey: string;
  sha256: string;
  byteSize: number;
  encryptionKeyVersion: string;
}

export type KivStorageErrorCode =
  | "KIV_STORAGE_DISABLED"
  | "KIV_STORAGE_CONFIG_INVALID"
  | "KIV_STORAGE_ROOT_INVALID"
  | "KIV_ARTIFACT_NOT_FOUND"
  | "KIV_ARTIFACT_CORRUPT"
  | "KIV_ARTIFACT_KEY_UNAVAILABLE"
  | "KIV_ARTIFACT_SIZE_INVALID";

export class KivStorageError extends Error {
  constructor(readonly code: KivStorageErrorCode, message: string) {
    super(message);
    this.name = "KivStorageError";
  }
}

const OBJECT_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CASE_ID = OBJECT_KEY;
const ARTIFACT_KINDS = new Set<KivArtifactKind>([
  "national_card_front", "national_card_back", "selfie", "liveness_video", "hand_challenge_video",
]);
const MAGIC = Buffer.from("KIV1", "ascii");
const IV_BYTES = 12;
const TAG_BYTES = 16;
// Retain compatibility for previously stored ciphertext while bounding new uploads.
const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024;
const MAX_NEW_ARTIFACT_BYTES = MAX_UPLOAD_BYTES;

export function parseKivKeyring(raw: string | undefined, activeVersion: string | undefined): KivKeyring {
  if (!raw || !activeVersion || !/^[a-zA-Z0-9._-]{1,64}$/.test(activeVersion)) {
    throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV encryption keyring configuration is missing");
  }
  let values: unknown;
  try {
    values = JSON.parse(raw);
  } catch {
    throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV encryption keyring is malformed");
  }
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV encryption keyring must be a version-to-key object");
  }

  const keys = new Map<string, Buffer>();
  for (const [version, encoded] of Object.entries(values)) {
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(version) || typeof encoded !== "string") {
      throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV encryption keyring entry is invalid");
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32 || key.toString("base64") !== encoded) {
      throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV encryption keys must be canonical base64-encoded 256-bit keys");
    }
    keys.set(version, key);
  }
  if (!keys.has(activeVersion)) {
    throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "Active KIV encryption key version is not in the keyring");
  }
  return { activeVersion, keys };
}

/** Fail closed on managed/serverless runtimes that do not provide durable private disk. */
export type KivStorageEnvironment = Readonly<Record<string, string | undefined>>;

function deploymentFlagIsActive(value: string | undefined): boolean {
  return Boolean(value && !["false", "0", "no"].includes(value.trim().toLowerCase()));
}

export function resolveKivLocalStorageConfig(env: KivStorageEnvironment = process.env): KivLocalStorageConfig {
  if (env.KIV_STORAGE_MODE !== "local_encrypted") {
    throw new KivStorageError("KIV_STORAGE_DISABLED", "KIV local encrypted storage is not enabled");
  }
  if (deploymentFlagIsActive(env.AWS_LAMBDA_FUNCTION_NAME) || deploymentFlagIsActive(env.LAMBDA_TASK_ROOT)) {
    throw new KivStorageError("KIV_STORAGE_DISABLED", "KIV local artifact storage is unavailable on serverless hosting");
  }
  const root = env.KIV_STORAGE_ROOT?.trim();
  if (!root || !isAbsolute(root)) {
    throw new KivStorageError("KIV_STORAGE_ROOT_INVALID", "KIV_STORAGE_ROOT must be an absolute persistent path");
  }
  return {
    root,
    keyring: parseKivKeyring(env.KIV_KEYRING_JSON, env.KIV_ACTIVE_KEY_VERSION),
  };
}

function aadFor(input: { objectKey: string; caseId: string; artifactKind: KivArtifactKind }): Buffer {
  if (!OBJECT_KEY.test(input.objectKey) || !CASE_ID.test(input.caseId) || !ARTIFACT_KINDS.has(input.artifactKind)) {
    throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV artifact identity is invalid");
  }
  return Buffer.from(`karixo-kiv-v1\0${input.caseId}\0${input.artifactKind}\0${input.objectKey}`, "utf8");
}

async function safeObjectPath(rootPath: string, objectKey: string, createParent: boolean): Promise<{ root: string; path: string }> {
  if (!OBJECT_KEY.test(objectKey)) throw new KivStorageError("KIV_ARTIFACT_NOT_FOUND", "KIV artifact key is invalid");
  let root: string;
  try {
    if (!isAbsolute(rootPath)) throw new Error("not absolute");
    await mkdir(rootPath, { recursive: true, mode: 0o700 });
    root = await realpath(rootPath);
    const rootStat = await stat(root);
    if (!rootStat.isDirectory()) throw new Error("not a directory");
    if (process.platform !== "win32" && (rootStat.mode & 0o077) !== 0) {
      throw new KivStorageError("KIV_STORAGE_ROOT_INVALID", "KIV storage root permissions must be 0700 or stricter");
    }
  } catch (error) {
    if (error instanceof KivStorageError) throw error;
    throw new KivStorageError("KIV_STORAGE_ROOT_INVALID", "KIV storage root is unavailable or insecure");
  }

  const parentPath = join(root, objectKey.slice(0, 2));
  if (createParent) await mkdir(parentPath, { recursive: true, mode: 0o700 });
  let parent: string;
  try {
    parent = await realpath(parentPath);
  } catch {
    throw new KivStorageError("KIV_ARTIFACT_NOT_FOUND", "KIV artifact is not present");
  }
  const parentRelative = relative(root, parent);
  if (parentRelative === ".." || parentRelative.startsWith(`..${sep}`) || isAbsolute(parentRelative)) {
    throw new KivStorageError("KIV_STORAGE_ROOT_INVALID", "KIV artifact directory escapes the storage root");
  }
  if (process.platform !== "win32") await chmod(parent, 0o700);
  return { root, path: join(parent, `${objectKey}.kiv`) };
}

function encryptBytes(input: {
  plaintext: Buffer;
  objectKey: string;
  caseId: string;
  artifactKind: KivArtifactKind;
  keyring: KivKeyring;
}): Buffer {
  const key = input.keyring.keys.get(input.keyring.activeVersion);
  if (!key) throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "Active KIV encryption key is unavailable");
  const version = Buffer.from(input.keyring.activeVersion, "utf8");
  if (version.length < 1 || version.length > 64) throw new KivStorageError("KIV_STORAGE_CONFIG_INVALID", "KIV key version is invalid");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aadFor(input));
  const ciphertext = Buffer.concat([cipher.update(input.plaintext), cipher.final()]);
  const versionLength = Buffer.from([version.length]);
  return Buffer.concat([MAGIC, versionLength, version, iv, cipher.getAuthTag(), ciphertext]);
}

function decryptBytes(input: {
  encrypted: Buffer;
  expected: { objectKey: string; caseId: string; artifactKind: KivArtifactKind };
  keyring: KivKeyring;
}): Buffer {
  const { encrypted } = input;
  if (encrypted.length < MAGIC.length + 1 + 1 + IV_BYTES + TAG_BYTES || !encrypted.subarray(0, 4).equals(MAGIC)) {
    throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact envelope is invalid");
  }
  const versionLength = encrypted[4];
  if (versionLength < 1 || versionLength > 64) throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact key version is invalid");
  const versionStart = 5;
  const ivStart = versionStart + versionLength;
  const tagStart = ivStart + IV_BYTES;
  const ciphertextStart = tagStart + TAG_BYTES;
  if (encrypted.length < ciphertextStart) throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact envelope is truncated");
  const version = encrypted.subarray(versionStart, ivStart).toString("utf8");
  const key = input.keyring.keys.get(version);
  if (!key) throw new KivStorageError("KIV_ARTIFACT_KEY_UNAVAILABLE", "KIV artifact encryption key version is unavailable");

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(ivStart, tagStart));
    decipher.setAAD(aadFor(input.expected));
    decipher.setAuthTag(encrypted.subarray(tagStart, ciphertextStart));
    return Buffer.concat([decipher.update(encrypted.subarray(ciphertextStart)), decipher.final()]);
  } catch {
    throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact authentication failed");
  }
}

export async function writeEncryptedKivArtifact(input: {
  root: string;
  keyring: KivKeyring;
  caseId: string;
  artifactKind: KivArtifactKind;
  plaintext: Buffer;
}): Promise<StoredKivArtifact> {
  if (!Buffer.isBuffer(input.plaintext) || input.plaintext.length <= 0 || input.plaintext.length > MAX_NEW_ARTIFACT_BYTES) {
    throw new KivStorageError("KIV_ARTIFACT_SIZE_INVALID", "KIV artifact size is outside the allowed limit");
  }
  const objectKey = randomUUID();
  const encrypted = encryptBytes({ ...input, objectKey });
  const { path } = await safeObjectPath(input.root, objectKey, true);
  const tempPath = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(tempPath, "wx", 0o600);
    try {
      await handle.writeFile(encrypted);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempPath, path);
  } catch {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw new KivStorageError("KIV_STORAGE_ROOT_INVALID", "KIV artifact could not be stored securely");
  }

  return {
    objectKey,
    sha256: createHash("sha256").update(input.plaintext).digest("hex"),
    byteSize: input.plaintext.length,
    encryptionKeyVersion: input.keyring.activeVersion,
  };
}

export async function readDecryptedKivArtifact(input: {
  root: string;
  keyring: KivKeyring;
  objectKey: string;
  caseId: string;
  artifactKind: KivArtifactKind;
}): Promise<Buffer> {
  const { path } = await safeObjectPath(input.root, input.objectKey, false);
  let encrypted: Buffer;
  try {
    const noFollow = process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW ?? 0);
    const handle = await open(/*turbopackIgnore: true*/ path, fsConstants.O_RDONLY | noFollow);
    try {
      const metadata = await handle.stat();
      const maxEnvelopeBytes = MAX_ARTIFACT_BYTES + MAGIC.length + 1 + 64 + IV_BYTES + TAG_BYTES;
      if (!metadata.isFile() || metadata.size <= 0 || metadata.size > maxEnvelopeBytes || (process.platform !== "win32" && (metadata.mode & 0o077) !== 0)) {
        throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact file metadata is invalid");
      }
      encrypted = await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof KivStorageError) throw error;
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : null;
    if (code === "ENOENT") throw new KivStorageError("KIV_ARTIFACT_NOT_FOUND", "KIV artifact is not present");
    throw new KivStorageError("KIV_ARTIFACT_CORRUPT", "KIV artifact is not a safe regular file");
  }
  return decryptBytes({
    encrypted,
    expected: { objectKey: input.objectKey, caseId: input.caseId, artifactKind: input.artifactKind },
    keyring: input.keyring,
  });
}

export async function deleteEncryptedKivArtifact(root: string, objectKey: string): Promise<void> {
  const { path } = await safeObjectPath(root, objectKey, false);
  await rm(path, { force: true });
}
