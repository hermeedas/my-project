import { spawnSync } from "node:child_process";
import { join } from "node:path";

export function readWorkflowProfiles(root) {
  // Only pure taxonomy is evaluated. No DB URL, provider keys, or NODE_OPTIONS
  // from the migration process are passed to the derivation child.
  const probe = spawnSync(process.execPath, [join(root, "node_modules", "tsx", "dist", "cli.mjs"), "-e", `
    import { SERVICE_WORKFLOW_PROFILES } from './src/db/service-workflow.ts';
    console.log(JSON.stringify(SERVICE_WORKFLOW_PROFILES.map((p) => ({
      slug: p.slug,
      serviceCategory: p.defaultServiceCategory,
      bookingMode: p.defaultBookingMode,
      bookingType: p.defaultBookingType,
      allowedBookingModes: p.allowedBookingModes,
      supportsDeposit: p.supportsDeposit,
    }))));
  `], { cwd: root, env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 30_000 });
  if (probe.status !== 0) throw new Error("Cannot load workflow profile derivation");
  const profiles = JSON.parse(probe.stdout.trim().split("\n").pop());
  if (!Array.isArray(profiles) || profiles.length === 0 ||
      new Set(profiles.map(({ slug }) => slug)).size !== profiles.length) {
    throw new Error("Workflow profile derivation is empty or has duplicate slugs");
  }
  return profiles;
}
