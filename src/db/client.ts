import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

/**
 * A single pg Pool per server process. In dev, Next.js hot-reloads modules,
 * so we cache the pool on globalThis to avoid exhausting connections.
 *
 * Works with local Postgres and Neon (Neon pooled connection strings over TCP
 * are fully compatible with node-postgres).
 */
const globalForDb = globalThis as unknown as { __jitPool?: Pool };

export const pool =
  globalForDb.__jitPool ??
  new Pool({
    connectionString: env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    ssl: env.DATABASE_URL.includes("sslmode=require") ? { rejectUnauthorized: true } : undefined,
  });

if (process.env.NODE_ENV !== "production") globalForDb.__jitPool = pool;

export const db: Database = drizzle(pool, { schema });

export async function checkDatabase(): Promise<
  { ok: true; latencyMs: number } | { ok: false; error: string }
> {
  const started = Date.now();
  try {
    await pool.query("select 1");
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown error" };
  }
}
