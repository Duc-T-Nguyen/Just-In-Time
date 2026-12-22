/**
 * Integration tests for Phase 3 (Central Orchestration Engine):
 *  - Adding an overlapping event immediately generates an open conflict with actionable options
 *  - No event is modified automatically until the user calls `apply`
 *  - Applying a resolution updates the affected event and marks the conflict `resolved`
 *  - Dismissing a conflict prevents it from being recreated on subsequent runs
 *  - Duplicate cron sweeps create ZERO duplicate conflicts and ZERO spam notifications
 *  - activity_stream records sync, conflict, and approaching deadline events
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { activityStream, conflicts, events, users } from "@/db/schema";
import { createEvent, createSource, getEvent, syncSource } from "@/ingestion";
import {
  applyConflictResolution,
  dismissConflict,
  listConflicts,
  runOrchestratorSweep,
  type PushSender,
} from "@/orchestrator";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;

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

  const [u] = await db
    .insert(users)
    .values({
      email: "orch@utdallas.edu",
      displayName: "Orch Student",
      handle: "orch_student",
      timezone: "America/Chicago",
      pushSubscription: {
        endpoint: "https://push.example/sub/1",
        keys: { p256dh: "k1", auth: "a1" },
      },
      passwordHash: "x",
    })
    .returning();
  userId = u!.id;
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 3 orchestrator integration", () => {
  it("generates open conflict on overlapping event without mutating events, and applies resolution on user action", async () => {
    const startA = new Date(Date.now() + 24 * 3600_000);
    startA.setUTCMinutes(0, 0, 0);
    const endA = new Date(startA.getTime() + 75 * 60_000); // 1h15m lecture

    const lecture = await createEvent(
      userId,
      {
        title: "CS 3345 Lecture",
        startAt: startA,
        endAt: endA,
        isAllDay: false,
        eventType: "class",
        priorityScore: 30,
        status: "scheduled",
      },
      db,
    );

    const shiftStart = new Date(startA.getTime() - 30 * 60_000);
    const shiftEnd = new Date(endA.getTime() + 15 * 60_000);
    const shift = await createEvent(
      userId,
      {
        title: "Campus Shift",
        startAt: shiftStart,
        endAt: shiftEnd,
        isAllDay: false,
        eventType: "personal",
        priorityScore: 20,
        status: "scheduled",
      },
      db,
    );

    // 1. Overlapping event immediately generated an open conflict
    const open = await listConflicts(userId, "open", db);
    expect(open).toHaveLength(1);
    const conflict = open[0]!;
    expect(conflict.type).toBe("hard_overlap");
    expect(conflict.proposedResolutions.length).toBeGreaterThanOrEqual(2);

    // 2. User Autonomy Gate: neither event was modified automatically
    const shiftBefore = await getEvent(userId, shift.id, db);
    const lectureBefore = await getEvent(userId, lecture.id, db);
    expect(shiftBefore?.startAt.toISOString()).toBe(shiftStart.toISOString());
    expect(lectureBefore?.startAt.toISOString()).toBe(startA.toISOString());

    // 3. Applying a shift_event resolution updates the affected event and marks conflict resolved
    const shiftOpt = conflict.proposedResolutions.find((r) => r.kind === "shift_event")!;
    expect(shiftOpt?.patch?.eventId).toBe(shift.id);

    const applied = await applyConflictResolution(userId, conflict.id, shiftOpt.id, db);
    expect(applied.conflict.state).toBe("resolved");
    expect(applied.updatedEvent?.id).toBe(shift.id);
    expect(applied.updatedEvent?.startAt.toISOString()).toBe(shiftOpt.patch!.startAt);

    // No open conflicts remain
    expect(await listConflicts(userId, "open", db)).toHaveLength(0);
  });

  it("deduplicates conflicts & alerts across duplicate cron sweeps, respects dismiss, and logs sync/conflict/deadline to activity_stream", async () => {
    const now = new Date();
    const soon = new Date(now.getTime() + 12 * 3600_000); // 12h from now → triggers deadline alert
    const fmt = (d: Date) =>
      d
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\.\d{3}Z$/, "Z");

    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:sync-hw-1@elearning.utdallas.edu",
      "SUMMARY:CS 4347: Urgent Homework",
      `DTSTART:${fmt(soon)}`,
      `DTEND:${fmt(soon)}`,
      "URL:https://elearning.utdallas.edu/hw1",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const source = await createSource(
      userId,
      {
        type: "lms_ics",
        name: "UTD eLearning",
        feedUrl: "https://elearning.utdallas.edu/feed-orch-test.ics",
      },
      db,
    );
    await syncSource(userId, source.id, {
      db,
      fetchFn: async () => new Response(ics, { status: 200 }),
      now,
    });

    // Add two overlapping events in the future to test sweep dedup + dismiss
    const base = new Date(now.getTime() + 48 * 3600_000);
    base.setUTCMinutes(0, 0, 0);
    await createEvent(
      userId,
      {
        title: "Exam A",
        startAt: base,
        endAt: new Date(base.getTime() + 60 * 60_000),
        isAllDay: false,
        eventType: "exam",
        priorityScore: 90,
        status: "scheduled",
      },
      db,
    );
    await createEvent(
      userId,
      {
        title: "Study B",
        startAt: new Date(base.getTime() + 30 * 60_000),
        endAt: new Date(base.getTime() + 90 * 60_000),
        isAllDay: false,
        eventType: "study_session",
        priorityScore: 50,
        status: "scheduled",
      },
      db,
    );

    const pushSpy = vi.fn<PushSender>(async () => ({ delivered: true }));

    // Run cron sweep twice back-to-back
    const sweep1 = await runOrchestratorSweep({ db, now, pushSender: pushSpy });
    const sweep2 = await runOrchestratorSweep({ db, now, pushSender: pushSpy });

    expect(sweep1.conflictsCreated).toBe(0); // Already created immediately on createEvent
    expect(sweep2.conflictsCreated).toBe(0);
    expect(sweep2.alertsDispatched).toBe(0);
    expect(sweep2.deadlineAlertsDispatched).toBe(0);

    // Exactly 1 open conflict for Exam A + Study B
    const open = await listConflicts(userId, "open", db);
    expect(open).toHaveLength(1);

    // Dismissing prevents recreation on subsequent sweep
    await dismissConflict(userId, open[0]!.id, db);
    const sweep3 = await runOrchestratorSweep({ db, now, pushSender: pushSpy });
    expect(sweep3.conflictsCreated).toBe(0);
    expect(await listConflicts(userId, "open", db)).toHaveLength(0);

    // Verify activity_stream recorded sync, conflict, and deadline categories
    const stream = await db.select().from(activityStream).where(eq(activityStream.userId, userId));
    const categories = new Set(stream.map((s) => s.category));
    expect(categories.has("sync")).toBe(true);
    expect(categories.has("conflict")).toBe(true);
    expect(categories.has("deadline")).toBe(true);

    // Confirm no duplicate conflict rows exist in DB
    const allConflicts = await db.select().from(conflicts).where(eq(conflicts.userId, userId));
    expect(allConflicts.length).toBe(2); // 1 resolved from test 1 + 1 dismissed from test 2

    // Confirm events table still intact
    const allEvents = await db.select().from(events).where(eq(events.userId, userId));
    expect(allEvents.length).toBe(5);
  });
});
