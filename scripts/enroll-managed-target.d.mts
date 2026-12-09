import type { PoolConfig } from 'pg';

export interface EnrollmentClient {
  query(text: string, values?: readonly unknown[]): Promise<{
    rows: Array<Record<string, unknown>>;
    rowCount: number | null;
  }>;
}

export function enrollmentSettings(env?: Record<string, string | undefined>): {
  config: PoolConfig;
  targetId: string;
};

export function enrollManagedTarget(client: EnrollmentClient, targetId: string): Promise<{ enrolled: boolean }>;
