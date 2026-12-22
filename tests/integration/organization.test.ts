/**
 * Integration tests for Phase 4 (Intelligent Organization):
 *  - Upcoming exams and urgent assignments rank above distant or low-weight tasks
 *  - Every synced item exposes a verified source_url or detail_modal fallback
 *  - Completed/dismissed items drop cleanly out of Due Next / Open Conflicts
 *  - Phase 3 orchestrator sweep recalculates priority_score while respecting priority_override
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { calendarSources, events, users } from "@/db/schema";
import { createEvent, updateEvent } from "@/ingestion";
import { runOrchestratorSweep } from "@/orchestrator";
import { getDashboardFocus } from "@/organization";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let userId: string;
let sourceId: string;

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
      email: "org@utdallas.edu",
      displayName: "Org Student",
      handle: "org_student",
      timezone: "America/Chicago",
      passwordHash: "x",
    })
    .returning();
  userId = u!.id;

  const [src] = await db
    .insert(calendarSources)
    .values({
      userId,
      type: "lms_ics",
      name: "UTD eLearning",
      feedUrl: "https://elearning.utdallas.edu/feed-org.ics",
      syncStatus: "ok",
    })
    .returning();
  sourceId = src!.id;
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 4 organization integration", () => {
  it("ranks exams/urgent assignments highest, exposes verified origins, drops completed items, and updates scores on sweep", async () => {
    const now = new Date();
    const inHours = (h: number) => new Date(now.getTime() + h * 3600_000);

    // Insert synced exam (with verified URL) and synced assignment (without URL → detail_modal fallback)
    const [exam, syncedNoUrl] = await db
      .insert(events)
      .values([
        {
          userId,
          sourceId,
          externalUid: "org-exam-1",
          title: "CS 4347 Midterm Exam",
          startAt: inHours(18),
          endAt: inHours(19.5),
          eventType: "exam",
          sourceUrl: "https://elearning.utdallas.edu/webapps/exam/1",
          priorityScore: 0, // Intentionally stale — sweep should recalculate
        },
        {
          userId,
          sourceId,
          externalUid: "org-hw-1",
          title: "CS 3345 Urgent Homework",
          startAt: inHours(20),
          endAt: inHours(20),
          eventType: "assignment",
          sourceUrl: null,
          priorityScore: 0,
        },
      ])
      .returning();

    // Distant low-weight personal task
    const distantTask = await createEvent(
      userId,
      {
        title: "Clean desk",
        startAt: inHours(200),
        endAt: inHours(201),
        isAllDay: false,
        eventType: "personal",
        priorityScore: 0,
        status: "scheduled",
      },
      db,
    );

    // Manual task with explicit priorityOverride = 98
    const overriddenTask = await createEvent(
      userId,
      {
        title: "Scholarship Application (Pinned)",
        startAt: inHours(240),
        endAt: inHours(241),
        isAllDay: false,
        eventType: "personal",
        priorityScore: 0,
        priorityOverride: 98,
        status: "scheduled",
      },
      db,
    );

    // Phase 3 orchestrator sweep recalculates priority_score in DB
    await runOrchestratorSweep({ db, now });

    const [examAfterSweep] = await db.select().from(events).where(eq(events.id, exam!.id));
    const [overrideAfterSweep] = await db
      .select()
      .from(events)
      .where(eq(events.id, overriddenTask.id));
    expect(examAfterSweep!.priorityScore).toBeGreaterThanOrEqual(90);
    expect(overrideAfterSweep!.priorityScore).toBe(98);

    // Focus view ranking
    const focus = await getDashboardFocus(userId, { db, now });
    const ids = focus.dueNext.map((i) => i.id);
    expect(ids[0]).toBe(overriddenTask.id); // Pinned override 98
    expect(ids[1]).toBe(exam!.id); // Exam in 18h (93)
    expect(ids[2]).toBe(syncedNoUrl!.id); // Assignment in 20h (83)
    expect(ids.indexOf(distantTask.id)).toBeGreaterThan(ids.indexOf(syncedNoUrl!.id));

    // Origin verification & fallback
    const examItem = focus.dueNext.find((i) => i.id === exam!.id)!;
    expect(examItem.origin.kind).toBe("external_link");
    expect(examItem.origin.verifiedUrl).toBe("https://elearning.utdallas.edu/webapps/exam/1");

    const hwItem = focus.dueNext.find((i) => i.id === syncedNoUrl!.id)!;
    expect(hwItem.origin.kind).toBe("detail_modal");
    expect(hwItem.origin.verifiedUrl).toBeNull();
    expect(hwItem.origin.sourceName).toBe("UTD eLearning");

    // Marking an item complete drops it cleanly out of Due Next
    await updateEvent(userId, syncedNoUrl!.id, { status: "completed" }, db);
    const focusAfterComplete = await getDashboardFocus(userId, { db, now });
    expect(focusAfterComplete.dueNext.some((i) => i.id === syncedNoUrl!.id)).toBe(false);
  });
});
