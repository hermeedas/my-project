import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { runQueuedMaintenance } from "../src/services/maintenance/scheduler-run";

export async function runMaintenanceEffect(client: PoolClient, kind: string) {
  await runQueuedMaintenance(kind, drizzle(client));
}
