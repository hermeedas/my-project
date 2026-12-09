import type { Client } from "pg";

type QueryClient = Pick<Client, "query">;
type Profile = {
  slug: string;
  serviceCategory: string;
  bookingMode: string;
  bookingType: string;
  allowedBookingModes: readonly string[];
  supportsDeposit: boolean;
};
export function inspectManagedWorkflow(client: QueryClient, profiles: readonly Profile[]): Promise<{
  needsUpdate: number;
  needsInsert: number;
  unclassifiedClaims: number;
}>;
export function reconcileManagedWorkflow(client: QueryClient, profiles: readonly Profile[]): Promise<{
  updated: number;
  inserted: number;
  unclassifiedClaims: number;
}>;
