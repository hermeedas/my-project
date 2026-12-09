import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { claimSessionToken } from "../../e2e/helpers/isolated-auth";

const exec = promisify(execFile);

test("session claims are unique across concurrent workers and never reused on exhaustion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "karixo-session-pool-"));
  const tokens = Array.from({ length: 6 }, (_, i) => `synthetic-session-${i}`);
  const worker = `import { claimSessionToken } from './e2e/helpers/isolated-auth.ts';
    process.stdout.write(claimSessionToken(process.argv[1], 'client', JSON.parse(process.argv[2])));`;
  try {
    const results = await Promise.all(tokens.map(() =>
      exec(process.execPath, ["--import", "tsx", "--input-type=module", "-e", worker, dir, JSON.stringify(tokens)])
    ));
    assert.deepEqual(new Set(results.map((result) => result.stdout)), new Set(tokens));
    assert.throws(() => claimSessionToken(dir, "client", tokens), /session pool exhausted/);
    assert.equal(claimSessionToken(dir, "support", ["separate-role"]), "separate-role");
    assert.throws(() => claimSessionToken(dir, "../invalid" as never, tokens), /Invalid isolated fixture role/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
