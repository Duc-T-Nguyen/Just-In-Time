/**
 * Periodic background orchestrator worker.
 * Runs `runOrchestratorSweep()` immediately and then every 15 minutes.
 *
 * Usage:
 *   tsx scripts/worker.ts         # continuous 15-minute interval loop
 *   tsx scripts/worker.ts --once  # single sweep (for external cron)
 */
import "dotenv/config";
import { pool } from "../src/db/client";
import { runOrchestratorSweep } from "../src/orchestrator";

const INTERVAL_MS = 15 * 60_000;

async function tick() {
  const result = await runOrchestratorSweep();
  console.log("[orchestrator:sweep]", JSON.stringify(result));
}

async function main() {
  await tick();
  if (process.argv.includes("--once")) {
    await pool.end();
    return;
  }

  const timer = setInterval(() => {
    void tick().catch((err) => console.error("[orchestrator:sweep] error:", err));
  }, INTERVAL_MS);

  const shutdown = async () => {
    clearInterval(timer);
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
