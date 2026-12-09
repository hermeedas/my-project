import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_UPLOAD_BYTES } from "@/services/storage/file-limits";
import {
  KivStorageError,
  deleteEncryptedKivArtifact,
  parseKivKeyring,
  readDecryptedKivArtifact,
  resolveKivLocalStorageConfig,
  writeEncryptedKivArtifact,
} from "@/core/kiv/storage";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`, extra ?? "");
  }
}
async function expectCode(promise: Promise<unknown>, code: string): Promise<boolean> {
  try {
    await promise;
    return false;
  } catch (error) {
    return error instanceof KivStorageError && error.code === code;
  }
}
function throwsCode(fn: () => unknown, code: string): boolean {
  try {
    fn();
    return false;
  } catch (error) {
    return error instanceof KivStorageError && error.code === code;
  }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), "karixo-kiv-storage-test-"));
  try {
    const key = randomBytes(32);
    const keyring = parseKivKeyring(JSON.stringify({ k1: key.toString("base64") }), "k1");
    check("low-level KIV writer rejects artifacts above the shared 5 MiB ceiling", await expectCode(writeEncryptedKivArtifact({
      root,
      keyring,
      caseId: "123e4567-e89b-42d3-a456-426614174000",
      artifactKind: "selfie",
      plaintext: Buffer.alloc(MAX_UPLOAD_BYTES + 1),
    }), "KIV_ARTIFACT_SIZE_INVALID"));
    const plaintext = Buffer.from("private KIV test artifact — نباید روی دیسک plaintext بماند");
    const stored = await writeEncryptedKivArtifact({
      root,
      keyring,
      caseId: "123e4567-e89b-42d3-a456-426614174000",
      artifactKind: "selfie",
      plaintext,
    });
    const encryptedOnDisk = await readFile(join(root, stored.objectKey.slice(0, 2), `${stored.objectKey}.kiv`));
    check("local artifact is encrypted at rest and identified by digest", !encryptedOnDisk.includes(plaintext) && stored.sha256.length === 64);
    const recovered = await readDecryptedKivArtifact({
      root,
      keyring,
      objectKey: stored.objectKey,
      caseId: "123e4567-e89b-42d3-a456-426614174000",
      artifactKind: "selfie",
    });
    check("authenticated local read recovers the original artifact", recovered.equals(plaintext));
    check("AAD prevents moving an artifact to a different case", await expectCode(readDecryptedKivArtifact({
      root,
      keyring,
      objectKey: stored.objectKey,
      caseId: "123e4567-e89b-42d3-a456-426614174001",
      artifactKind: "selfie",
    }), "KIV_ARTIFACT_CORRUPT"));
    check("unknown historical key version fails closed", await expectCode(readDecryptedKivArtifact({
      root,
      keyring: parseKivKeyring(JSON.stringify({ k2: randomBytes(32).toString("base64") }), "k2"),
      objectKey: stored.objectKey,
      caseId: "123e4567-e89b-42d3-a456-426614174000",
      artifactKind: "selfie",
    }), "KIV_ARTIFACT_KEY_UNAVAILABLE"));

    if (process.platform !== "win32") {
      const linked = await writeEncryptedKivArtifact({
        root,
        keyring,
        caseId: "123e4567-e89b-42d3-a456-426614174001",
        artifactKind: "selfie",
        plaintext,
      });
      const objectPath = join(root, linked.objectKey.slice(0, 2), `${linked.objectKey}.kiv`);
      const externalPath = join(root, "outside-private-object");
      await writeFile(externalPath, plaintext, { mode: 0o600 });
      await rm(objectPath);
      await symlink(externalPath, objectPath);
      check("artifact read refuses a symlinked object path", await expectCode(readDecryptedKivArtifact({
        root,
        keyring,
        objectKey: linked.objectKey,
        caseId: "123e4567-e89b-42d3-a456-426614174001",
        artifactKind: "selfie",
      }), "KIV_ARTIFACT_CORRUPT"));
      await rm(objectPath, { force: true });
      await rm(externalPath, { force: true });
    }
    await deleteEncryptedKivArtifact(root, stored.objectKey);
    check("encrypted object deletion is supported for retention workers", await expectCode(readDecryptedKivArtifact({
      root,
      keyring,
      objectKey: stored.objectKey,
      caseId: "123e4567-e89b-42d3-a456-426614174000",
      artifactKind: "selfie",
    }), "KIV_ARTIFACT_NOT_FOUND"));

    check("serverless storage configuration is rejected", throwsCode(() => resolveKivLocalStorageConfig({ KIV_STORAGE_MODE: "local_encrypted", KIV_STORAGE_ROOT: root, KIV_ACTIVE_KEY_VERSION: "k1", KIV_KEYRING_JSON: JSON.stringify({ k1: key.toString("base64") }), AWS_LAMBDA_FUNCTION_NAME: "fixture-lambda" }), "KIV_STORAGE_DISABLED"));
    check("storage mode is opt-in", throwsCode(() => resolveKivLocalStorageConfig({ KIV_STORAGE_MODE: "supabase", KIV_STORAGE_ROOT: root }), "KIV_STORAGE_DISABLED"));
    check("malformed or undersized keys are rejected", throwsCode(() => parseKivKeyring(JSON.stringify({ k1: Buffer.alloc(8).toString("base64") }), "k1"), "KIV_STORAGE_CONFIG_INVALID"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log(`\nKIV encrypted storage checks: ${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
