import type { Pool, PoolClient, QueryConfig, QueryResult } from 'pg';
type QueueHealth = { overdue: boolean; failed: boolean };
export function enqueueReleaseProbe(tx: Pool | PoolClient, key: string): Promise<QueryResult<{ id: string }>>;
export function enqueueMaintenance(pool: Pool, proof?: QueryConfig): Promise<number | null>;
export function deliverOne(pool: Pool, proof?: QueryConfig, maintenance?: (client:PoolClient,kind:string) => Promise<void>): Promise<'idle' | 'succeeded' | 'retry' | 'dead' | 'busy'>;
export function retryDeadProbe(tx: Pool | PoolClient, key: string): Promise<QueryResult<{ id: string }>>;
export function writeWorkerHeartbeat(pool: Pool, sha: string, health?: QueueHealth): Promise<void>;
export function readQueueHealth(pool: Pool): Promise<QueueHealth>;
