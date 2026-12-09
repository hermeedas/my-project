#!/usr/bin/env node
// Reproducible full-suite run against a fresh, private Unix-socket PostgreSQL
// cluster. The delegated runner scrubs the environment, migrates the empty
// database, seeds canonical reference/RBAC data, selects the PostgreSQL rate
// limiter, runs all 76 suites, and destroys the cluster on exit.
//
// This path deliberately does not load dotenv files or consume DATABASE_URL.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
if (process.getuid?.() === 0) {
  console.error("Refusing to run disposable PostgreSQL as root; use a non-root account.");
  process.exit(2);
}

const platform = process.platform === "linux" ? `linux-${process.arch}`
  : process.platform === "darwin" ? `darwin-${process.arch}` : "";
if (!platform) {
  console.error(`No embedded PostgreSQL binary mapping for ${process.platform}/${process.arch}.`);
  process.exit(2);
}

const bin = resolve(root, "node_modules", "@embedded-postgres", platform, "native", "bin");
for (const executable of ["initdb", "pg_ctl", "postgres"]) {
  if (!existsSync(resolve(bin, executable))) {
    console.error(`Missing disposable PostgreSQL binary: ${resolve(bin, executable)}`);
    console.error("Install project dependencies including optional platform packages, then retry.");
    process.exit(2);
  }
}

const result = spawnSync("bash", ["scripts/tests/run-local-acceptance.sh", bin, "active"], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
if (result.error) {
  console.error(`Could not start the isolated full-suite runner: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
