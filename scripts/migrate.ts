/**
 * Reversible migration runner.
 *
 * drizzle-kit generates forward SQL in ./drizzle (ordered by meta/_journal.json).
 * Each forward migration must have a hand-written companion rollback at
 * ./drizzle/down/<tag>.down.sql. Every migration runs inside a transaction.
 *
 * Usage:
 *   tsx scripts/migrate.ts up          # apply all pending
 *   tsx scripts/migrate.ts down [n=1]  # roll back the last n
 *   tsx scripts/migrate.ts reset       # roll back everything, then re-apply
 *   tsx scripts/migrate.ts status
 */
import "dotenv/config";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "drizzle");
const TABLE = "_jit_migrations";

type JournalEntry = { idx: number; tag: string; when: number };

function loadJournal(): JournalEntry[] {
  const journal = JSON.parse(
    readFileSync(path.join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8"),
  ) as {
    entries: JournalEntry[];
  };
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

function splitStatements(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(--[^\n]*\n?)+$/.test(s));
}

function readSql(file: string): string[] {
  if (!existsSync(file))
    throw new Error(`Missing migration file: ${path.relative(process.cwd(), file)}`);
  return splitStatements(readFileSync(file, "utf8"));
}

async function ensureTable(client: Client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      tag text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
}

async function applied(client: Client): Promise<string[]> {
  const res = await client.query<{ tag: string }>(`SELECT tag FROM ${TABLE} ORDER BY tag`);
  return res.rows.map((r) => r.tag);
}

async function runInTx(client: Client, statements: string[], after: () => Promise<void>) {
  await client.query("BEGIN");
  try {
    for (const stmt of statements) await client.query(stmt);
    await after();
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

export async function migrateUp(client: Client) {
  await ensureTable(client);
  const done = new Set(await applied(client));
  let count = 0;
  for (const entry of loadJournal()) {
    if (done.has(entry.tag)) continue;
    const stmts = readSql(path.join(MIGRATIONS_DIR, `${entry.tag}.sql`));
    // Validate the rollback exists before applying forward.
    readSql(path.join(MIGRATIONS_DIR, "down", `${entry.tag}.down.sql`));
    await runInTx(client, stmts, async () => {
      await client.query(`INSERT INTO ${TABLE}(tag) VALUES ($1)`, [entry.tag]);
    });
    console.log(`  ↑ applied ${entry.tag}`);
    count++;
  }
  console.log(count ? `Applied ${count} migration(s).` : "Database is up to date.");
}

export async function migrateDown(client: Client, steps: number) {
  await ensureTable(client);
  const done = await applied(client);
  const journal = loadJournal()
    .filter((e) => done.includes(e.tag))
    .reverse();
  const targets = journal.slice(0, steps);
  for (const entry of targets) {
    const stmts = readSql(path.join(MIGRATIONS_DIR, "down", `${entry.tag}.down.sql`));
    await runInTx(client, stmts, async () => {
      await client.query(`DELETE FROM ${TABLE} WHERE tag = $1`, [entry.tag]);
    });
    console.log(`  ↓ rolled back ${entry.tag}`);
  }
  console.log(
    targets.length ? `Rolled back ${targets.length} migration(s).` : "Nothing to roll back.",
  );
}

async function status(client: Client) {
  await ensureTable(client);
  const done = new Set(await applied(client));
  for (const e of loadJournal()) console.log(`  [${done.has(e.tag) ? "x" : " "}] ${e.tag}`);
}

async function main() {
  const [cmd = "up", arg] = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    switch (cmd) {
      case "up":
        await migrateUp(client);
        break;
      case "down":
        await migrateDown(client, Math.max(1, Number(arg ?? 1)));
        break;
      case "reset":
        await migrateDown(client, Number.MAX_SAFE_INTEGER);
        await migrateUp(client);
        break;
      case "status":
        await status(client);
        break;
      default:
        throw new Error(`Unknown command "${cmd}". Use up | down [n] | reset | status`);
    }
  } finally {
    await client.end();
  }
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
