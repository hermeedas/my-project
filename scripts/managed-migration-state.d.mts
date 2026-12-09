import type { Client } from "pg";

type QueryClient = Pick<Client, "query">;
type Marker = { tag: string; sha256: string; completed_at: Date | null };

export function migrationChecksum(sqlText: string): string;
export function inspectMigrationState(
  rows: ReadonlyArray<Marker>,
  appliedTags: ReadonlySet<string>,
  sources: ReadonlyMap<string, { sha256: string }>,
): "valid" | "unfinished" | "mismatch";
export function ensureManagedMigrationState(client: QueryClient): Promise<void>;
export function beginManagedMigration(client: QueryClient, tag: string, sha256: string): Promise<void>;
export function finishManagedMigration(client: QueryClient, tag: string, sha256: string): Promise<void>;
