/**
 * Seed script — 3 UT Dallas students with overlapping schedules, upcoming
 * assignments/exams, a detected conflict, connections, a study group with an
 * open proposal, activity items, and messages. Dates are relative to "now" so
 * the data always looks upcoming.
 *
 * Usage: npm run db:seed   (wipes all app tables first; refuses in production)
 * All seeded users share the password: Password123!
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import * as schema from "../src/db/schema";
import {
  activityStream,
  calendarSources,
  conflicts,
  connections,
  events,
  messages,
  studyGroupMembers,
  studyGroups,
  studyProposals,
  users,
  type NewEvent,
} from "../src/db/schema";
import {
  addDays,
  formatLocalDate,
  isoWeekday,
  localDateOf,
  zonedTimeToUtc,
  type LocalDate,
} from "../src/lib/time";

export const SEED_PASSWORD = "Password123!";
const CAMPUS_TZ = "America/Chicago";
const ELEARNING = "https://elearning.utdallas.edu";

type ClassMeeting = {
  code: string;
  section: string;
  title: string;
  days: number[]; // ISO weekdays
  start: [number, number];
  end: [number, number];
  room: string;
  courseId: number;
};

const CLASSES: Record<string, ClassMeeting> = {
  cs3345_001: {
    code: "CS 3345",
    section: "001",
    title: "Data Structures and Introduction to Algorithmic Analysis",
    days: [1, 3],
    start: [10, 0],
    end: [11, 15],
    room: "ECSS 2.410",
    courseId: 140211,
  },
  cs3345_002: {
    code: "CS 3345",
    section: "002",
    title: "Data Structures and Introduction to Algorithmic Analysis",
    days: [2, 4],
    start: [10, 0],
    end: [11, 15],
    room: "ECSW 1.315",
    courseId: 140212,
  },
  cs3341_001: {
    code: "CS 3341",
    section: "001",
    title: "Probability and Statistics in Computer Science",
    days: [2, 4],
    start: [13, 0],
    end: [14, 15],
    room: "GR 2.530",
    courseId: 140198,
  },
  math2418_003: {
    code: "MATH 2418",
    section: "003",
    title: "Linear Algebra",
    days: [1, 3],
    start: [11, 30],
    end: [12, 45],
    room: "SLC 1.102",
    courseId: 139877,
  },
  cs4347_001: {
    code: "CS 4347",
    section: "001",
    title: "Database Systems",
    days: [2, 4],
    start: [14, 30],
    end: [15, 45],
    room: "ECSS 2.306",
    courseId: 140340,
  },
  ecs2390_005: {
    code: "ECS 2390",
    section: "005",
    title: "Professional and Technical Communication",
    days: [5],
    start: [9, 0],
    end: [10, 15],
    room: "JO 4.614",
    courseId: 139502,
  },
};

async function main() {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to seed in production (pass --force to override).");
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  const now = new Date();
  const today = localDateOf(now, CAMPUS_TZ);
  // Monday of the current week (campus time).
  const weekStart = addDays(today, 1 - isoWeekday(today));
  const at = (d: LocalDate, h: number, m: number, tz = CAMPUS_TZ) => zonedTimeToUtc(d, h, m, tz);
  const inDays = (n: number) => addDays(today, n);

  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);

  await db.transaction(async (tx) => {
    await tx.execute(sql`
      TRUNCATE messages, study_proposal_votes, study_proposals, study_group_members, study_groups, connections,
               activity_stream, conflicts, events, calendar_sources, users
      RESTART IDENTITY CASCADE`);

    // ---------------- users ----------------
    const [alex, priya, marcus] = await tx
      .insert(users)
      .values([
        {
          email: "alex.nguyen@utdallas.edu",
          displayName: "Alex Nguyen",
          handle: "alex_nguyen",
          university: "The University of Texas at Dallas",
          timezone: "America/Chicago",
          privacySettings: {
            shareAvailabilityByDefault: true,
            discoverable: true,
            shareActivity: true,
          },
          passwordHash,
        },
        {
          email: "priya.patel@utdallas.edu",
          displayName: "Priya Patel",
          handle: "priya_p",
          university: "The University of Texas at Dallas",
          timezone: "America/Chicago",
          privacySettings: {
            shareAvailabilityByDefault: true,
            discoverable: true,
            shareActivity: true,
          },
          passwordHash,
        },
        {
          // Remote co-op this term → different timezone to exercise conversions.
          email: "marcus.johnson@utdallas.edu",
          displayName: "Marcus Johnson",
          handle: "marcus_j",
          university: "The University of Texas at Dallas",
          timezone: "America/New_York",
          privacySettings: {
            shareAvailabilityByDefault: false,
            discoverable: true,
            shareActivity: false,
          },
          passwordHash,
        },
      ])
      .returning();
    if (!alex || !priya || !marcus) throw new Error("user insert failed");

    // ---------------- calendar_sources ----------------
    const feed = (u: string) => `${ELEARNING}/webapps/calendar/calendarFeed/${u}/learn.ics`;
    const [alexSrc, priyaSrc, marcusSrc] = await tx
      .insert(calendarSources)
      .values([
        {
          userId: alex.id,
          type: "lms_ics",
          name: "UTD eLearning",
          feedUrl: feed("a1f3c9e2"),
          syncStatus: "ok",
          lastSyncedAt: new Date(now.getTime() - 20 * 60_000),
          etagOrHash: 'W/"6f2a-18c"',
        },
        {
          userId: priya.id,
          type: "lms_ics",
          name: "UTD eLearning",
          feedUrl: feed("b7d40a11"),
          syncStatus: "ok",
          lastSyncedAt: new Date(now.getTime() - 45 * 60_000),
          etagOrHash: 'W/"91be-18c"',
        },
        {
          // Last sync failed; previously-synced events are preserved.
          userId: marcus.id,
          type: "lms_ics",
          name: "UTD eLearning",
          feedUrl: feed("c09e55f4"),
          syncStatus: "error",
          lastSyncedAt: new Date(now.getTime() - 26 * 3600_000),
          etagOrHash: 'W/"33c0-18b"',
          lastError: "HTTP 503 Service Unavailable from elearning.utdallas.edu",
        },
      ])
      .returning();
    if (!alexSrc || !priyaSrc || !marcusSrc) throw new Error("source insert failed");

    // ---------------- events ----------------
    const classEvents = (
      userId: string,
      sourceId: string,
      keys: (keyof typeof CLASSES)[],
    ): NewEvent[] => {
      const rows: NewEvent[] = [];
      for (let offset = 0; offset < 21; offset++) {
        const d = addDays(weekStart, offset);
        for (const key of keys) {
          const c = CLASSES[key]!;
          if (!c.days.includes(isoWeekday(d))) continue;
          rows.push({
            userId,
            sourceId,
            externalUid: `utd-${c.code.replace(" ", "").toLowerCase()}-${c.section}-${formatLocalDate(d)}@elearning.utdallas.edu`,
            title: `${c.code}.${c.section} ${c.title}`,
            description: `Lecture — ${c.room}`,
            startAt: at(d, ...c.start),
            endAt: at(d, ...c.end),
            eventType: "class",
            sourceUrl: `${ELEARNING}/webapps/blackboard/execute/launcher?type=Course&id=_${c.courseId}_1`,
            priorityScore: 30,
          });
        }
      }
      return rows;
    };

    const due = (
      userId: string,
      sourceId: string | null,
      key: keyof typeof CLASSES,
      slug: string,
      title: string,
      day: LocalDate,
      type: "assignment" | "exam",
      priority: number,
      opts: { start?: [number, number]; end?: [number, number]; description?: string } = {},
    ): NewEvent => {
      const c = CLASSES[key]!;
      const start = opts.start ?? [23, 59];
      const end = opts.end ?? start;
      return {
        userId,
        sourceId,
        externalUid: sourceId ? `utd-${slug}@elearning.utdallas.edu` : null,
        title: `${c.code}: ${title}`,
        description: opts.description ?? null,
        startAt: at(day, ...start),
        endAt: at(day, ...end),
        eventType: type,
        sourceUrl: `${ELEARNING}/webapps/assignment/uploadAssignment?course_id=_${c.courseId}_1&content_id=_${slug}`,
        priorityScore: priority,
      };
    };

    const alexEvents: NewEvent[] = [
      ...classEvents(alex.id, alexSrc.id, ["cs3345_001", "math2418_003", "cs3341_001"]),
      due(
        alex.id,
        alexSrc.id,
        "cs3345_001",
        "cs3345-hw4",
        "Homework 4 — AVL Trees",
        inDays(2),
        "assignment",
        80,
      ),
      due(
        alex.id,
        alexSrc.id,
        "cs3341_001",
        "cs3341-ps6",
        "Problem Set 6 — Conditional Probability",
        inDays(3),
        "assignment",
        70,
      ),
      due(
        alex.id,
        alexSrc.id,
        "math2418_003",
        "math2418-exam2",
        "Exam 2 (Ch. 4–6)",
        inDays(6),
        "exam",
        95,
        {
          start: [19, 0],
          end: [20, 45],
          description: "Evening exam — SLC 1.102. Bring student ID.",
        },
      ),
      due(
        alex.id,
        alexSrc.id,
        "cs3345_001",
        "cs3345-proj2",
        "Project 2 — Hash Map Implementation",
        inDays(9),
        "assignment",
        75,
      ),
    ];
    const priyaEvents: NewEvent[] = [
      ...classEvents(priya.id, priyaSrc.id, ["cs3345_001", "cs4347_001", "ecs2390_005"]),
      due(
        priya.id,
        priyaSrc.id,
        "cs3345_001",
        "cs3345-hw4",
        "Homework 4 — AVL Trees",
        inDays(2),
        "assignment",
        80,
      ),
      due(
        priya.id,
        priyaSrc.id,
        "cs4347_001",
        "cs4347-milestone2",
        "Project Milestone 2 — ER Diagram",
        inDays(3),
        "assignment",
        85,
      ),
      due(
        priya.id,
        priyaSrc.id,
        "cs4347_001",
        "cs4347-midterm",
        "Midterm Exam",
        inDays(4),
        "exam",
        95,
        { start: [14, 30], end: [15, 45] },
      ),
      due(
        priya.id,
        priyaSrc.id,
        "ecs2390_005",
        "ecs2390-memo",
        "Technical Memo Draft",
        inDays(4),
        "assignment",
        60,
      ),
    ];
    const marcusEvents: NewEvent[] = [
      ...classEvents(marcus.id, marcusSrc.id, ["cs3345_002", "cs3341_001"]),
      due(
        marcus.id,
        marcusSrc.id,
        "cs3345_002",
        "cs3345-002-hw4",
        "Homework 4 — AVL Trees",
        inDays(3),
        "assignment",
        80,
      ),
      due(
        marcus.id,
        marcusSrc.id,
        "cs3341_001",
        "cs3341-ps6",
        "Problem Set 6 — Conditional Probability",
        inDays(3),
        "assignment",
        70,
      ),
      due(marcus.id, marcusSrc.id, "cs3341_001", "cs3341-quiz5", "Quiz 5", inDays(5), "exam", 85, {
        start: [20, 0],
        end: [20, 30],
        description: "Online via eLearning — 30 minute timed quiz.",
      }),
    ];

    // Manual (no source) entries.
    const nextMon = isoWeekday(today) === 1 ? today : addDays(weekStart, 7);
    const manual: NewEvent[] = [
      {
        // Overlaps MATH 2418 (11:30–12:45) → seeded hard_overlap conflict.
        userId: alex.id,
        title: "Shift — Comet Cafe",
        description: "Student Union barista shift",
        startAt: at(nextMon, 11, 0),
        endAt: at(nextMon, 13, 0),
        eventType: "personal",
        priorityScore: 40,
      },
      {
        userId: alex.id,
        title: "Gym — Activity Center",
        startAt: at(inDays(1), 17, 0),
        endAt: at(inDays(1), 18, 0),
        eventType: "personal",
        priorityScore: 10,
      },
      {
        // Times in Marcus's local zone (Eastern).
        userId: marcus.id,
        title: "Co-op standup (remote)",
        description: "Daily team sync",
        startAt: at(inDays(1), 9, 30, "America/New_York"),
        endAt: at(inDays(1), 10, 0, "America/New_York"),
        eventType: "personal",
        priorityScore: 35,
      },
      {
        userId: priya.id,
        title: "Library study block — CS 4347 midterm",
        startAt: at(inDays(2), 18, 0),
        endAt: at(inDays(2), 20, 0),
        eventType: "study_session",
        priorityScore: 50,
      },
      {
        userId: priya.id,
        title: "Read Ch. 7 (Normalization)",
        status: "completed",
        startAt: at(inDays(-1), 20, 0),
        endAt: at(inDays(-1), 21, 0),
        eventType: "personal",
        priorityScore: 20,
      },
    ];

    const inserted = await tx
      .insert(events)
      .values([...alexEvents, ...priyaEvents, ...marcusEvents, ...manual])
      .returning({
        id: events.id,
        userId: events.userId,
        title: events.title,
        startAt: events.startAt,
        endAt: events.endAt,
      });

    // ---------------- conflicts ----------------
    const shift = inserted.find((e) => e.userId === alex.id && e.title.startsWith("Shift"));
    const math = inserted.find(
      (e) =>
        e.userId === alex.id &&
        e.title.startsWith("MATH 2418.003") &&
        shift &&
        e.startAt < shift.endAt &&
        shift.startAt < e.endAt,
    );
    const priyaMidterm = inserted.find((e) => e.userId === priya.id && e.title.includes("Midterm"));
    const priyaMilestone = inserted.find(
      (e) => e.userId === priya.id && e.title.includes("Milestone 2"),
    );
    if (!shift || !math || !priyaMidterm || !priyaMilestone)
      throw new Error("conflict anchors missing");

    await tx.insert(conflicts).values([
      {
        userId: alex.id,
        eventAId: math.id,
        eventBId: shift.id,
        type: "hard_overlap",
        severity: "high",
        proposedResolutions: [
          {
            id: "shift-later",
            kind: "shift_event",
            label: "Move “Shift — Comet Cafe” to 13:00–15:00 (after MATH 2418)",
            patch: {
              eventId: shift.id,
              startAt: at(nextMon, 13, 0).toISOString(),
              endAt: at(nextMon, 15, 0).toISOString(),
            },
          },
          {
            id: "shift-earlier",
            kind: "shift_event",
            label: "Move “Shift — Comet Cafe” to 07:30–09:30 (before classes)",
            patch: {
              eventId: shift.id,
              startAt: at(nextMon, 7, 30).toISOString(),
              endAt: at(nextMon, 9, 30).toISOString(),
            },
          },
          { id: "ack", kind: "acknowledge", label: "Keep both — I'll miss part of the lecture" },
        ],
      },
      {
        userId: priya.id,
        eventAId: priyaMilestone.id,
        eventBId: priyaMidterm.id,
        type: "workload_cluster",
        severity: "medium",
        proposedResolutions: [
          {
            id: "ack",
            kind: "acknowledge",
            label: "Acknowledge: 3 high-priority deadlines within 48 hours",
          },
        ],
      },
    ]);

    // ---------------- connections ----------------
    await tx.insert(connections).values([
      { requesterId: alex.id, addresseeId: priya.id, status: "accepted", shareAvailability: true },
      {
        requesterId: marcus.id,
        addresseeId: alex.id,
        status: "accepted",
        shareAvailability: false,
      },
      {
        requesterId: marcus.id,
        addresseeId: priya.id,
        status: "pending",
        shareAvailability: false,
      },
    ]);

    // ---------------- study groups ----------------
    const [group] = await tx
      .insert(studyGroups)
      .values({ name: "CS 3345 Data Structures Crew", courseCode: "CS 3345", createdBy: priya.id })
      .returning();
    if (!group) throw new Error("group insert failed");
    await tx.insert(studyGroupMembers).values([
      { groupId: group.id, userId: priya.id, role: "owner" },
      { groupId: group.id, userId: alex.id, role: "member" },
      { groupId: group.id, userId: marcus.id, role: "member" },
    ]);

    const [proposal] = await tx
      .insert(studyProposals)
      .values({
        groupId: group.id,
        proposerId: priya.id,
        candidateWindows: [
          {
            start: at(inDays(1), 15, 0).toISOString(),
            end: at(inDays(1), 17, 0).toISOString(),
            score: 0.92,
            availableCount: 3,
          },
          {
            start: at(inDays(1), 19, 0).toISOString(),
            end: at(inDays(1), 21, 0).toISOString(),
            score: 0.81,
            availableCount: 3,
          },
          {
            start: at(inDays(2), 16, 0).toISOString(),
            end: at(inDays(2), 18, 0).toISOString(),
            score: 0.64,
            availableCount: 2,
          },
        ],
        status: "open",
      })
      .returning();
    if (!proposal) throw new Error("proposal insert failed");

    // ---------------- activity_stream ----------------
    await tx.insert(activityStream).values([
      {
        userId: alex.id,
        category: "sync",
        payload: { sourceId: alexSrc.id, status: "ok", eventsUpserted: alexEvents.length },
      },
      {
        userId: priya.id,
        category: "sync",
        payload: { sourceId: priyaSrc.id, status: "ok", eventsUpserted: priyaEvents.length },
      },
      {
        userId: marcus.id,
        category: "sync",
        payload: { sourceId: marcusSrc.id, status: "error", error: "HTTP 503 Service Unavailable" },
      },
      {
        userId: alex.id,
        category: "conflict",
        payload: {
          type: "hard_overlap",
          title: "Shift — Comet Cafe overlaps MATH 2418.003",
          startAt: math.startAt.toISOString(),
        },
      },
      {
        userId: alex.id,
        category: "deadline",
        payload: {
          title: "CS 3345: Homework 4 — AVL Trees",
          dueAt: at(inDays(2), 23, 59).toISOString(),
        },
      },
      {
        userId: priya.id,
        category: "deadline",
        isRead: true,
        payload: { title: "CS 4347: Midterm Exam", dueAt: at(inDays(4), 14, 30).toISOString() },
      },
      ...[alex, marcus].map((u) => ({
        userId: u.id,
        actorId: priya.id,
        category: "study_invite" as const,
        payload: { groupId: group.id, proposalId: proposal.id, groupName: group.name },
      })),
      {
        userId: priya.id,
        actorId: marcus.id,
        category: "connection",
        payload: { status: "pending", fromHandle: "marcus_j" },
      },
    ]);

    // ---------------- messages ----------------
    const mins = (n: number) => new Date(now.getTime() - n * 60_000);
    await tx.insert(messages).values([
      {
        senderId: priya.id,
        recipientId: alex.id,
        body: "Did you start the AVL rotations on HW4 yet?",
        createdAt: mins(180),
        readAt: mins(170),
      },
      {
        senderId: alex.id,
        recipientId: priya.id,
        body: "Halfway — double rotations are killing me. Study session tomorrow?",
        createdAt: mins(165),
        readAt: mins(160),
      },
      {
        senderId: priya.id,
        recipientId: alex.id,
        body: "Yes! I just sent a proposal to the group.",
        createdAt: mins(150),
      },
      {
        senderId: marcus.id,
        groupId: group.id,
        body: "I'm remote this term (Eastern time) — evenings work best for me.",
        createdAt: mins(90),
      },
      {
        senderId: priya.id,
        groupId: group.id,
        body: "Noted, the 7–9pm slot should work then.",
        createdAt: mins(60),
      },
    ]);
  });

  const counts = await pool.query<{ table: string; n: string }>(`
    SELECT 'users' AS table, count(*) AS n FROM users UNION ALL
    SELECT 'calendar_sources', count(*) FROM calendar_sources UNION ALL
    SELECT 'events', count(*) FROM events UNION ALL
    SELECT 'conflicts', count(*) FROM conflicts UNION ALL
    SELECT 'activity_stream', count(*) FROM activity_stream UNION ALL
    SELECT 'connections', count(*) FROM connections UNION ALL
    SELECT 'study_groups', count(*) FROM study_groups UNION ALL
    SELECT 'study_group_members', count(*) FROM study_group_members UNION ALL
    SELECT 'study_proposals', count(*) FROM study_proposals UNION ALL
    SELECT 'messages', count(*) FROM messages`);
  console.log("Seed complete:");
  for (const r of counts.rows) console.log(`  ${r.table.padEnd(20)} ${r.n}`);
  console.log(
    `\nLogin with any of: alex.nguyen@utdallas.edu, priya.patel@utdallas.edu, marcus.johnson@utdallas.edu`,
  );
  console.log(`Password: ${SEED_PASSWORD}`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
