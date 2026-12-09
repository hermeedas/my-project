import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KivModelReadinessError, verifyKivLocalModel, type KivLocalModelLock } from "@/core/kiv/model-artifact";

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
    return error instanceof KivModelReadinessError && error.code === code;
  }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), "karixo-kiv-model-test-"));
  const outside = await mkdtemp(join(tmpdir(), "karixo-kiv-model-outside-"));
  try {
    const bytes = Buffer.from("locally provisioned model artifact");
    const digest = createHash("sha256").update(bytes).digest("hex");
    await mkdir(join(root, "ocr"));
    await writeFile(join(root, "ocr", "fas.onnx"), bytes);

    const lock: KivLocalModelLock = {
      task: "ocr_fa",
      modelId: "test-farsi-ocr",
      version: "1.0.0",
      relativePath: "ocr/fas.onnx",
      sha256: digest,
      license: {
        spdxId: "Apache-2.0",
        reviewStatus: "approved",
        evidenceReference: "legal-review:KIV-MODEL-TEST",
      },
    };

    const verified = await verifyKivLocalModel(lock, root);
    check("approved local artifact verifies against its pinned SHA-256", verified.sha256 === digest && verified.sizeBytes === bytes.length);
    check("verification reports model identity without fetching a URL", verified.modelId === lock.modelId && verified.absolutePath.startsWith(root));

    check("unreviewed model license blocks loading", await expectCode(verifyKivLocalModel({ ...lock, license: { ...lock.license, reviewStatus: "pending" } }, root), "LICENSE_NOT_APPROVED"));
    check("modified model bytes fail checksum verification", await expectCode(verifyKivLocalModel({ ...lock, sha256: "0".repeat(64) }, root), "MODEL_HASH_MISMATCH"));
    check("path traversal outside the model root is rejected", await expectCode(verifyKivLocalModel({ ...lock, relativePath: "../outside/model.onnx" }, root), "MODEL_PATH_OUTSIDE_ROOT"));

    await writeFile(join(outside, "model.onnx"), bytes);
    await symlink(join(outside, "model.onnx"), join(root, "escape.onnx"));
    check("symlinks cannot escape the approved model root", await expectCode(verifyKivLocalModel({ ...lock, relativePath: "escape.onnx" }, root), "MODEL_PATH_OUTSIDE_ROOT"));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }

  console.log(`\nKIV model supply-chain checks: ${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
