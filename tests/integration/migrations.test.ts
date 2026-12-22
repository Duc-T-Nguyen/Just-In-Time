/**
 * Integration: migrations apply from a fresh DB, roll back, and re-apply;
 * key constraints (idempotent sync key, message target) are enforced.
 * Runs against <DATABASE_URL>_test, created on demand.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { migrateDown, migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let client: Client;
const silence = () => {
  const log = console.log;
  console.log = () => {};
  return () => (console.log = log);
};

async function tables(): Promise<string[]> {
  const res = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_jit_migrations' ORDER BY 1`,
  );
  return res.rows.map((r) => r.tablename);
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  client = new Client({ connectionString: testUrl });
  await client.connect();
});

afterAll(async () => {
  await client?.end();
});

describe("migrations", () => {
  const expected = [
    "activity_stream",
    "calendar_sources",
    "conflicts",
    "connections",
    "events",
    "messages",
    "study_group_members",
    "study_groups",
    "study_proposal_votes",
    "study_proposals",
    "users",
  ];

  it("apply cleanly to a fresh database", async () => {
    const restore = silence();
    await migrateUp(client);
    restore();
    expect(await tables()).toEqual(expected);
  });

  it("roll back completely and re-apply without error", async () => {
    const restore = silence();
    await migrateDown(client, Number.MAX_SAFE_INTEGER);
    const afterDown = await tables();
    const types = await client.query(`SELECT 1 FROM pg_type WHERE typname = 'event_type'`);
    await migrateUp(client);
    restore();
    expect(afterDown).toEqual([]);
    expect(types.rowCount).toBe(0);
    expect(await tables()).toEqual(expected);
  });

  it("enforces unique (source_id, external_uid) on events", async () => {
    const {
      rows: [u],
    } = await client.query(
      `INSERT INTO users (email, display_name, handle, password_hash) VALUES ('t@utdallas.edu','T','tester','x') RETURNING id`,
    );
    const {
      rows: [s],
    } = await client.query(
      `INSERT INTO calendar_sources (user_id, type, feed_url) VALUES ($1,'lms_ics','https://e.example/f.ics') RETURNING id`,
      [u.id],
    );
    const insert = () =>
      client.query(
        `INSERT INTO events (user_id, source_id, external_uid, title, start_at, end_at)
         VALUES ($1, $2, 'uid-1', 'HW', now(), now() + interval '1 hour')`,
        [u.id, s.id],
      );
    await insert();
    await expect(insert()).rejects.toMatchObject({ code: "23505" });

    // Manual events (null source) may share a null external_uid.
    const manual = () =>
      client.query(
        `INSERT INTO events (user_id, title, start_at, end_at) VALUES ($1, 'Gym', now(), now())`,
        [u.id],
      );
    await manual();
    await expect(manual()).resolves.toBeDefined();
  });

  it("enforces case-insensitive unique email and single message target", async () => {
    await expect(
      client.query(
        `INSERT INTO users (email, display_name, handle, password_hash) VALUES ('T@UTDALLAS.EDU','T2','tester2','x')`,
      ),
    ).rejects.toMatchObject({ code: "23505" });

    const {
      rows: [u],
    } = await client.query(`SELECT id FROM users LIMIT 1`);
    await expect(
      client.query(`INSERT INTO messages (sender_id, body) VALUES ($1, 'orphan')`, [u.id]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("creates required indexes on hot query paths", async () => {
    const res = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const names = new Set(res.rows.map((r) => r.indexname));
    expect(names.has("events_user_start_idx")).toBe(true);
    expect(names.has("conflicts_user_state_idx")).toBe(true);
    expect(names.has("events_source_external_uid_uq")).toBe(true);
    expect(names.has("activity_stream_user_created_idx")).toBe(true);
    expect(names.has("messages_recipient_created_idx")).toBe(true);
    expect(names.has("messages_group_created_idx")).toBe(true);
  });
});
