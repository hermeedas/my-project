import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyRestoreArtifacts } from "../verify-restore-artifacts.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "karixo-restore-check-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const rootPath = join(base, "restored");
  const manifestPath = join(base, "manifest.json");
  await mkdir(join(rootPath, "objects"), { recursive: true });
  const data = ["synthetic database", "synthetic document"];
  const files = [{ kind: "database", path: "data.dump" }, { kind: "object", path: "objects/private.bin" }]
    .map((f, i) => ({ ...f, bytes: Buffer.byteLength(data[i]), sha256: sha(data[i]) }));
  for (const [i, f] of files.entries()) await writeFile(join(rootPath, f.path), data[i]);
  async function pin(entries = files) {
    const text = JSON.stringify({ version: 1, files: entries });
    await writeFile(manifestPath, text);
    return { rootPath, manifestPath, manifestSha256: sha(text) };
  }
  return { rootPath, manifestPath, files, data, pin };
}

test("approved manifest checks both artifact kinds without claiming an application restore", async (t) => {
  const { pin, files } = await fixture(t);
  const opts = await pin();
  const report = await verifyRestoreArtifacts(opts);
  assert.deepEqual(report, { kind: "restore_artifact_integrity", version: 1, allListedArtifactsMatch: true,
    fullCoverageVerified: false, functionalRestoreVerified: false, pitrVerified: false,
    entries: [{ slot: 0, kind: "database", finding: "match" }, { slot: 1, kind: "object", finding: "match" }] });
  for (const artifact of files) assert.ok(!JSON.stringify(report).includes(artifact.path));
  assert.equal(spawnSync(process.execPath, ["scripts/verify-restore-artifacts.mjs", opts.rootPath, opts.manifestPath, opts.manifestSha256]).status, 0);
});

test("different bytes, size and missing artifacts fail integrity; symlinks are not followed", async (t) => {
  const { pin, rootPath, files } = await fixture(t);
  const opts = await pin();
  const db = join(rootPath, files[0].path);
  const object = join(rootPath, files[1].path);
  await writeFile(db, "x".repeat(files[0].bytes));
  await writeFile(object, "short");
  const res = await verifyRestoreArtifacts(opts);
  assert.deepEqual(res.entries.map((r) => r.finding), ["checksum_mismatch", "size_mismatch"]);
  assert.equal(spawnSync(process.execPath, ["scripts/verify-restore-artifacts.mjs", opts.rootPath, opts.manifestPath, opts.manifestSha256]).status, 1);
  await rm(object);
  assert.equal((await verifyRestoreArtifacts(opts)).entries[1].finding, "missing");
  await symlink(db, object);
  assert.equal((await verifyRestoreArtifacts(opts)).entries[1].finding, "unsafe_path");
  await rm(join(rootPath, "objects"), { recursive: true });
  await symlink(rootPath, join(rootPath, "objects"));
  assert.equal((await verifyRestoreArtifacts(opts)).entries[1].finding, "unsafe_path");
});

test("unpinned, incomplete, malformed and path-unsafe manifests fail as input errors", async (t) => {
  const { pin, files } = await fixture(t);
  const opts = await pin();
  await assert.rejects(verifyRestoreArtifacts({ ...opts, manifestSha256: "0".repeat(64) }), /PIN_MISMATCH/);
  assert.equal(spawnSync(process.execPath, ["scripts/verify-restore-artifacts.mjs", opts.rootPath, opts.manifestPath, "bad"]).status, 2);
  for (const name of ["../outside", "/etc/data", "objects//file", "objects/sub\\file"]) {
    await assert.rejects(verifyRestoreArtifacts(await pin([files[0], { ...files[1], path: name }])), /MANIFEST_INVALID/);
  }
  await assert.rejects(verifyRestoreArtifacts(await pin([files[0], files[0]])), /MANIFEST_INVALID/);
  await assert.rejects(verifyRestoreArtifacts(await pin([files[0], { ...files[0], path: "second.dump" }])), /MANIFEST_INCOMPLETE/);
});
