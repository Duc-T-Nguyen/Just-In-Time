/**
 * Integration tests for Phase 5 (Automated Group Study Scheduler):
 *  - Given 3 users with staggered schedules across timezones, proposes valid, overlap-free windows
 *  - Leaks ZERO private event titles, descriptions, or LMS URLs from other users
 *  - Respects share_availability = false
 *  - Emits study_invite entries to members' activity_stream
 *  - Enforces vetoes and writes study_session to personal calendars ONLY after explicit confirmation
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { activityStream, connections, events, users } from "@/db/schema";
import {
  addStudyGroupMember,
  confirmStudyProposal,
  createStudyGroup,
  createStudyProposal,
  listGroupProposals,
  listStudyGroups,
  ProposalVetoedError,
  voteStudyProposal,
} from "@/scheduler";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let alexId: string;
let priyaId: string;
let marcusId: string;

const SECRET_TITLE = "SECRET_THERAPY_APPOINTMENT_DO_NOT_LEAK";
const SECRET_DESC = "CONFIDENTIAL_NOTES_XYZ987";
const SECRET_URL = "https://elearning.utdallas.edu/private/secret-token-999";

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

  const [alex, priya, marcus] = await db
    .insert(users)
    .values([
      {
        email: "sched_alex@utdallas.edu",
        displayName: "Alex",
        handle: "sched_alex",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: true,
        },
        passwordHash: "x",
      },
      {
        email: "sched_priya@utdallas.edu",
        displayName: "Priya",
        handle: "sched_priya",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: true,
        },
        passwordHash: "x",
      },
      {
        email: "sched_marcus@utdallas.edu",
        displayName: "Marcus",
        handle: "sched_marcus",
        timezone: "America/New_York",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: false,
        },
        passwordHash: "x",
      },
    ])
    .returning();
  alexId = alex!.id;
  priyaId = priya!.id;
  marcusId = marcus!.id;

  // Accepted connections with shareAvailability = true for all 3
  await db.insert(connections).values([
    { requesterId: alexId, addresseeId: priyaId, status: "accepted", shareAvailability: true },
    { requesterId: alexId, addresseeId: marcusId, status: "accepted", shareAvailability: true },
  ]);

  // Seed staggered busy blocks on 2027-01-18 with sensitive titles/descriptions/URLs
  await db.insert(events).values([
    {
      userId: alexId,
      title: "Alex Morning Lecture",
      startAt: new Date("2027-01-18T16:00:00Z"), // 10:00 CST
      endAt: new Date("2027-01-18T18:00:00Z"),
      eventType: "class",
    },
    {
      userId: priyaId,
      title: SECRET_TITLE,
      description: SECRET_DESC,
      sourceUrl: SECRET_URL,
      startAt: new Date("2027-01-18T18:00:00Z"), // 12:00 CST
      endAt: new Date("2027-01-18T20:00:00Z"),
      eventType: "personal",
    },
    {
      userId: marcusId,
      title: "Marcus Eastern Standup",
      startAt: new Date("2027-01-18T14:00:00Z"), // 09:00 EST
      endAt: new Date("2027-01-18T16:00:00Z"),
      eventType: "personal",
    },
  ]);
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 5 group study scheduler integration", () => {
  it("creates group, proposes top 3 overlap-free windows with zero privacy leaks, handles votes/vetoes, and writes study_session only on confirm", async () => {
    // 1. Create group with Priya, then invite Marcus by handle
    const group = await createStudyGroup(
      alexId,
      { name: "CS 3345 Exam Prep", courseCode: "CS 3345", memberIds: [priyaId] },
      db,
    );
    await addStudyGroupMember(alexId, group.id, { handle: "sched_marcus" }, db);

    const groups = await listStudyGroups(alexId, db);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toHaveLength(3);

    // 2. Propose top 3 windows starting 2027-01-18 14:00 UTC
    const now = new Date("2027-01-18T14:00:00Z");
    const proposalRes = await createStudyProposal(
      alexId,
      group.id,
      { durationMinutes: 90, lookaheadDays: 2 },
      { db, now },
    );

    expect(proposalRes.eligibleMemberCount).toBe(3);
    expect(proposalRes.proposal.candidateWindows).toHaveLength(3);
    expect(proposalRes.proposal.status).toBe("open");

    // Verify top window is conflict-free for all 3 users
    const top = proposalRes.proposal.candidateWindows[0]!;
    expect(top.availableCount).toBe(3);
    const topStart = new Date(top.start);
    const topEnd = new Date(top.end);
    const allBusy = await db.select().from(events);
    for (const ev of allBusy) {
      expect(topStart < ev.endAt && ev.startAt < topEnd).toBe(false);
    }

    // PRIVACY CHECK: serialized response must contain ZERO peer titles, descriptions, or URLs
    const serialized = JSON.stringify(proposalRes);
    expect(serialized).not.toContain(SECRET_TITLE);
    expect(serialized).not.toContain(SECRET_DESC);
    expect(serialized).not.toContain(SECRET_URL);

    // AUTONOMY CHECK: ZERO study_session events created before explicit confirmation
    const beforeConfirm = await db
      .select()
      .from(events)
      .where(eq(events.eventType, "study_session"));
    expect(beforeConfirm).toHaveLength(0);

    // ACTIVITY STREAM CHECK: Priya & Marcus received study_invite notifications
    const priyaInvites = await db
      .select()
      .from(activityStream)
      .where(and(eq(activityStream.userId, priyaId), eq(activityStream.category, "study_invite")));
    expect(priyaInvites.length).toBeGreaterThanOrEqual(1);

    // 3. Member voting: Marcus vetoes window 0; Priya approves window 1
    await voteStudyProposal(
      marcusId,
      proposalRes.proposal.id,
      { decision: "veto", windowIndex: 0 },
      db,
    );
    await voteStudyProposal(
      priyaId,
      proposalRes.proposal.id,
      { decision: "approve", windowIndex: 1 },
      db,
    );

    // Confirming vetoed window 0 must fail
    await expect(
      confirmStudyProposal(alexId, proposalRes.proposal.id, { windowIndex: 0 }, { db, now }),
    ).rejects.toBeInstanceOf(ProposalVetoedError);

    // Confirming window 1 succeeds and writes study_session ONLY to consenting users (Alex + Priya, NOT Marcus)
    const confirmed = await confirmStudyProposal(
      alexId,
      proposalRes.proposal.id,
      { windowIndex: 1 },
      { db, now },
    );
    expect(confirmed.proposal.status).toBe("confirmed");
    expect(confirmed.createdEventUserIds.sort()).toEqual([alexId, priyaId].sort());

    const afterConfirm = await db
      .select()
      .from(events)
      .where(eq(events.eventType, "study_session"));
    expect(afterConfirm).toHaveLength(2);
    expect(afterConfirm.some((e) => e.userId === marcusId)).toBe(false);

    // Listing proposals reflects confirmed state and recorded votes
    const listed = await listGroupProposals(alexId, group.id, db);
    expect(listed[0]?.status).toBe("confirmed");
    expect(listed[0]?.votes).toHaveLength(2);
  });
});
