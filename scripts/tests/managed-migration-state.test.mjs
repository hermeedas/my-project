import assert from "node:assert/strict";
import test from "node:test";
import { inspectMigrationState, migrationChecksum } from "../managed-migration-state.mjs";

const tag = "0000_test";
const sha256 = migrationChecksum("SELECT 1;");
const sources = new Map([[tag, { sha256 }]]);
const completed = { tag, sha256, completed_at: new Date(0) };

test("only completed matching markers are valid; legacy tags are not retroactively verified", () => {
  assert.equal(inspectMigrationState([completed], new Set([tag]), sources), "valid");
  assert.equal(inspectMigrationState([], new Set([tag]), sources), "valid");
  assert.equal(inspectMigrationState([completed], new Set(), sources), "mismatch");
  assert.equal(inspectMigrationState([{ ...completed, sha256: migrationChecksum("SELECT 2;") }], new Set([tag]), sources), "mismatch");
  assert.equal(inspectMigrationState([completed], new Set([tag]), new Map()), "mismatch");
  assert.equal(inspectMigrationState([{ ...completed, completed_at: null }], new Set([tag]), sources), "unfinished");
});
