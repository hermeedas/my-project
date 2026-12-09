import type { Pool, PoolClient } from "pg";
export async function identityTransaction<T>(pool: Pool, run: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  let destroy = false;
  try {
    await c.query("BEGIN");
    const result = await run(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    try { await c.query("ROLLBACK"); } catch { destroy = true; }
    throw error;
  } finally { c.release(destroy); }
}
