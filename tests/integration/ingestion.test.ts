/**
 * Integration tests for Phase 2 (ingestion):
 *  - Importing a sample UTD eLearning .ics feed creates expected events with preserved source_url
 *  - Re-running sync creates ZERO duplicates and updates changed fields in place
 *  - Broken feed URL records sync_status='error' + last_error and preserves existing events
 *  - Manual events can be created, listed, edited, marked complete, and deleted (with user isolation)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { activityStream, calendarSources, events, users } from "@/db/schema";
import {
  createEvent,
  createSource,
  deleteEvent,
  deleteSource,
  getEvent,
  listEvents,
  listSources,
  syncSource,
  updateEvent,
} from "@/ingestion";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

const sampleIcs = readFileSync(
  path.resolve(import.meta.dirname, "../fixtures/utd-elearning-sample.ics"),
  "utf8",
);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userAId: string;
let userBId: string;

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const migClient = new Client({ connectionString: testUrl });
  await migClient.connect();
  const origLog = console.log;
  console.log = () => {};
  await migrateUp(migClient);
  console.log = origLog;
  await migClient.end();

  pool = new Pool({ connectionString: testUrl });
  db = drizzle(pool, { schema });

  const [a, b] = await db
    .insert(users)
    .values([
      {
        email: "ingesta@utdallas.edu",
        displayName: "Ingest A",
        handle: "ingest_a",
        timezone: "America/Chicago",
        passwordHash: "x",
      },
      {
        email: "ingestb@utdallas.edu",
        displayName: "Ingest B",
        handle: "ingest_b",
        timezone: "America/New_York",
        passwordHash: "x",
      },
    ])
    .returning();
  userAId = a!.id;
  userBId = b!.id;
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 2 ingestion integration", () => {
  const syncNow = new Date("2027-01-15T12:00:00Z");

  it("imports UTD .ics feed, is idempotent on re-sync, and preserves events on broken feed", async () => {
    const source = await createSource(
      userAId,
      {
        type: "lms_ics",
        name: "UTD eLearning",
        feedUrl: "https://elearning.utdallas.edu/webapps/calendar/calendarFeed/test/learn.ics",
      },
      db,
    );

    const mockOkFetch: typeof fetch = async () =>
      new Response(sampleIcs, {
        status: 200,
        headers: { "content-type": "text/calendar" },
      });

    // 1. Initial sync
    const first = await syncSource(userAId, source.id, { db, fetchFn: mockOkFetch, now: syncNow });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.upsertedCount).toBe(6);
      expect(first.source.syncStatus).toBe("ok");
      expect(first.source.lastError).toBeNull();
    }

    const syncedEvents = await listEvents(userAId, { sourceId: source.id }, db);
    expect(syncedEvents).toHaveLength(6);
    const hw = syncedEvents.find((e) => e.externalUid === "utd-cs3345-hw4@elearning.utdallas.edu");
    expect(hw?.sourceUrl).toBe(
      "https://elearning.utdallas.edu/webapps/assignment/uploadAssignment?course_id=_140211_1&content_id=_hw4",
    );
    expect(hw?.startAt.toISOString()).toBe("2027-01-23T05:59:00.000Z");

    // 2. Re-running sync on the same feed (with an updated title on HW4) creates ZERO duplicates
    const updatedIcs = sampleIcs.replace(
      "SUMMARY:CS 3345: Homework 4 \\, AVL Trees",
      "SUMMARY:CS 3345: Homework 4 (Extended)",
    );
    const second = await syncSource(userAId, source.id, {
      db,
      fetchFn: async () => new Response(updatedIcs, { status: 200 }),
      now: new Date("2027-01-15T13:00:00Z"),
    });
    expect(second.ok).toBe(true);

    const afterResync = await listEvents(userAId, { sourceId: source.id }, db);
    expect(afterResync).toHaveLength(6); // Zero duplicates!
    const hwUpdated = afterResync.find(
      (e) => e.externalUid === "utd-cs3345-hw4@elearning.utdallas.edu",
    );
    expect(hwUpdated?.id).toBe(hw?.id); // Same row updated in place
    expect(hwUpdated?.title).toBe("CS 3345: Homework 4 (Extended)");

    // 3. Simulating a broken feed URL logs the error and preserves all 6 existing events
    const broken = await syncSource(userAId, source.id, {
      db,
      fetchFn: async () =>
        new Response("Service Unavailable", { status: 503, statusText: "Service Unavailable" }),
      now: new Date("2027-01-15T14:00:00Z"),
    });
    expect(broken.ok).toBe(false);
    expect(broken.source.syncStatus).toBe("error");
    expect(broken.source.lastError).toContain("503");

    const afterError = await listEvents(userAId, { sourceId: source.id }, db);
    expect(afterError).toHaveLength(6); // Existing events preserved!

    const [srcRow] = await db
      .select()
      .from(calendarSources)
      .where(eq(calendarSources.id, source.id));
    expect(srcRow?.syncStatus).toBe("error");
    expect(srcRow?.lastError).toContain("503");

    const streamRows = await db
      .select()
      .from(activityStream)
      .where(eq(activityStream.userId, userAId));
    expect(streamRows.length).toBeGreaterThanOrEqual(3);

    // 4. Listing sources includes eventCount; deleting source succeeds
    const sources = await listSources(userAId, db);
    expect(sources[0]?.eventCount).toBe(6);
    expect(await deleteSource(userBId, source.id, db)).toBe(false); // Ownership check
    expect(await deleteSource(userAId, source.id, db)).toBe(true);
  });

  it("supports full manual event CRUD with user isolation", async () => {
    const created = await createEvent(
      userAId,
      {
        title: "Study for CS 3345",
        description: "Review red-black trees",
        startAt: new Date("2027-01-20T20:00:00Z"),
        endAt: new Date("2027-01-20T22:00:00Z"),
        isAllDay: false,
        eventType: "study_session",
        priorityScore: 50,
        status: "scheduled",
      },
      db,
    );
    expect(created.sourceId).toBeNull();
    expect(created.status).toBe("scheduled");

    // Edit title and mark complete
    const updated = await updateEvent(
      userAId,
      created.id,
      { title: "Study for CS 3345 (Done)", status: "completed" },
      db,
    );
    expect(updated?.title).toBe("Study for CS 3345 (Done)");
    expect(updated?.status).toBe("completed");

    // User B cannot view, update, or delete User A's event
    expect(await getEvent(userBId, created.id, db)).toBeNull();
    expect(await updateEvent(userBId, created.id, { title: "Hijack" }, db)).toBeNull();
    expect(await deleteEvent(userBId, created.id, db)).toBe(false);

    // User A deletes event
    expect(await deleteEvent(userAId, created.id, db)).toBe(true);
    expect(await getEvent(userAId, created.id, db)).toBeNull();

    // Ensure no orphaned row
    const remaining = await db.select().from(events).where(eq(events.id, created.id));
    expect(remaining).toHaveLength(0);
  });
});
