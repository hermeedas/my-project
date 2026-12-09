#!/usr/bin/env node
// Offline integrity check for a quiescent isolated restore directory. It never
// connects to a database/object store, restores artifacts, or follows symlinks.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_FILES = 500;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_FILE_BYTES = 2 ** 40;

function validateManifest(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.files) || value.files.length < 2 || value.files.length > MAX_FILES) {
    throw new Error("RESTORE_MANIFEST_INVALID");
  }
  const paths = new Set();
  const kinds = new Set();
  for (const f of value.files) {
    if (!f || !["database", "object"].includes(f.kind) || typeof f.path !== "string" || f.path.length > 500 ||
        !f.path.split("/").every((p) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(p)) || paths.has(f.path) ||
        typeof f.sha256 !== "string" || !DIGEST.test(f.sha256) || !Number.isSafeInteger(f.bytes) || f.bytes < 1 || f.bytes > MAX_FILE_BYTES) {
      throw new Error("RESTORE_MANIFEST_INVALID");
    }
    paths.add(f.path);
    kinds.add(f.kind);
  }
  if (kinds.size !== 2) throw new Error("RESTORE_MANIFEST_INCOMPLETE");
  return value.files;
}

async function readManifest(path, expected) {
  if (!DIGEST.test(expected ?? "")) throw new Error("RESTORE_MANIFEST_PIN_INVALID");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const meta = await handle.stat();
    if (!meta.isFile() || meta.size < 1 || meta.size > MAX_MANIFEST_BYTES) throw new Error("RESTORE_MANIFEST_INVALID");
    const bytes = Buffer.alloc(MAX_MANIFEST_BYTES + 1);
    let read = 0;
    while (read < bytes.length) {
      const part = await handle.read(bytes, read, bytes.length - read, null);
      if (part.bytesRead === 0) break;
      read += part.bytesRead;
    }
    if (read !== meta.size || read > MAX_MANIFEST_BYTES) throw new Error("RESTORE_MANIFEST_INVALID");
    const content = bytes.subarray(0, read);
    if (createHash("sha256").update(content).digest("hex") !== expected) throw new Error("RESTORE_MANIFEST_PIN_MISMATCH");
    return validateManifest(JSON.parse(content.toString("utf8")));
  } finally { await handle.close(); }
}

async function checkFile(root, f) {
  let target = root;
  const segments = f.path.split("/");
  try {
    // This tool assumes a quiescent isolated tree; it is not a filesystem
    // sandbox for adversarial writers replacing parent directories mid-run.
    for (const [i, segment] of segments.entries()) {
      target = join(target, segment);
      const meta = await lstat(target);
      if (meta.isSymbolicLink() || (i < segments.length - 1 ? !meta.isDirectory() : !meta.isFile())) return "unsafe_path";
    }
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat();
      if (!before.isFile()) return "unsafe_path";
      if (before.size !== f.bytes) return "size_mismatch";
      const hash = createHash("sha256");
      let seen = 0;
      // Stream only the expected length plus one byte so growth is detected
      // without an unbounded read. FileHandle remains open for the final stat.
      for await (const chunk of handle.createReadStream({ autoClose: false, start: 0, end: f.bytes })) {
        seen += chunk.length;
        hash.update(chunk);
      }
      const after = await handle.stat();
      if (seen !== f.bytes || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return "changed_during_read";
      return hash.digest("hex") === f.sha256 ? "match" : "checksum_mismatch";
    } finally { await handle.close(); }
  } catch (error) {
    if (error?.code === "ENOENT") return "missing";
    if (error?.code === "ELOOP") return "unsafe_path";
    return "unreadable";
  }
}

export async function verifyRestoreArtifacts({ rootPath, manifestPath, manifestSha256 }) {
  const root = resolve(rootPath);
  if (root === "/" || await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error("RESTORE_ROOT_INVALID");
  const files = await readManifest(manifestPath, manifestSha256);
  const entries = [];
  for (const [slot, f] of files.entries()) entries.push({ slot, kind: f.kind, finding: await checkFile(root, f) });
  return { kind: "restore_artifact_integrity", version: 1, allListedArtifactsMatch: entries.every((r) => r.finding === "match"),
    fullCoverageVerified: false, functionalRestoreVerified: false, pitrVerified: false, entries };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 5) throw new Error("RESTORE_VERIFY_USAGE");
    const [, , rootPath, manifestPath, manifestSha256] = process.argv;
    const report = await verifyRestoreArtifacts({ rootPath, manifestPath, manifestSha256 });
    console.log(JSON.stringify(report));
    if (!report.allListedArtifactsMatch) process.exitCode = 1;
  } catch (error) {
    const code = /^RESTORE_[A-Z_]+$/.test(error?.message ?? "") ? error.message : "RESTORE_VERIFY_INPUT_UNAVAILABLE";
    console.error(code);
    if (code === "RESTORE_VERIFY_USAGE") console.error("Usage: node scripts/verify-restore-artifacts.mjs <restore-directory> <manifest.json> <approved-manifest-sha256>");
    process.exitCode = 2;
  }
}
