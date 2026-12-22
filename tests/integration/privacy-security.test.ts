/**
 * Phase 8 Authorization & Privacy Boundary Integration Tests:
 *  - Unshared calendars (share_availability = false) are excluded from peer reads & group scheduling
 *  - Blocked peers are excluded from search, availability, messaging, and group scheduling
 *  - Private event titles, descriptions, and LMS URLs never leak in any peer/scheduler response
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { connections, events, users } from "@/db/schema";
import { createStudyGroup, createStudyProposal } from "@/scheduler";
import {
  getPeerAvailability,
  listMessages,
  searchPeers,
  sendMessage,
  SocialForbiddenError,
} from "@/social";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let ownerId: string;
let unsharedId: string;
let blockedId: string;

const SENSITIVE_TITLE = "COUNSELING_SESSION_TOP_SECRET";
const SENSITIVE_DESC = "PERSONAL_MEDICAL_NOTE_8842";
const SENSITIVE_URL = "https://elearning.utdallas.edu/private/secret-exam-key";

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

  const [owner, unshared, blocked] = await db
    .insert(users)
    .values([
      {
        email: "sec_owner@utdallas.edu",
        displayName: "Sec Owner",
        handle: "sec_owner",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: false,
        },
        passwordHash: "x",
      },
      {
        email: "sec_unshared@utdallas.edu",
        displayName: "Sec Unshared",
        handle: "sec_unshared",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: false,
        },
        passwordHash: "x",
      },
      {
        email: "sec_blocked@utdallas.edu",
        displayName: "Sec Blocked",
        handle: "sec_blocked",
        timezone: "America/New_York",
        privacySettings: {
          shareAvailabilityByDefault: true,
          discoverable: true,
          shareActivity: true,
        },
        passwordHash: "x",
      },
    ])
    .returning();

  ownerId = owner!.id;
  unsharedId = unshared!.id;
  blockedId = blocked!.id;

  // Accepted connection with shareAvailability = false; blocked connection with blockedId
  await db.insert(connections).values([
    { requesterId: ownerId, addresseeId: unsharedId, status: "accepted", shareAvailability: false },
    { requesterId: blockedId, addresseeId: ownerId, status: "blocked", shareAvailability: false },
  ]);

  const start = new Date("2027-01-19T16:00:00Z");
  const end = new Date("2027-01-19T18:00:00Z");
  await db.insert(events).values([
    {
      userId: unsharedId,
      title: SENSITIVE_TITLE,
      description: SENSITIVE_DESC,
      sourceUrl: SENSITIVE_URL,
      startAt: start,
      endAt: end,
      eventType: "personal",
    },
    {
      userId: blockedId,
      title: SENSITIVE_TITLE,
      description: SENSITIVE_DESC,
      sourceUrl: SENSITIVE_URL,
      startAt: start,
      endAt: end,
      eventType: "personal",
    },
  ]);
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 8 authorization and privacy boundaries", () => {
  it("blocks access to unshared calendars and blocked peers across availability, messaging, search, and scheduler", async () => {
    // 1. Unshared calendar: rejected by availability endpoint (403)
    await expect(getPeerAvailability(ownerId, unsharedId, {}, db)).rejects.toBeInstanceOf(
      SocialForbiddenError,
    );

    // 2. Blocked peer: rejected by availability, messaging, and hidden from search
    await expect(getPeerAvailability(ownerId, blockedId, {}, db)).rejects.toBeInstanceOf(
      SocialForbiddenError,
    );
    await expect(
      sendMessage(ownerId, { recipientId: blockedId, body: "Blocked DM" }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);
    await expect(
      listMessages(ownerId, { peerId: blockedId, limit: 10 }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);
    expect((await searchPeers(ownerId, "sec_blocked", 10, db)).length).toBe(0);

    // 3. Group scheduler excludes both unshared and blocked members' calendars and leaks zero metadata
    const group = await createStudyGroup(
      ownerId,
      { name: "Privacy Check Group", courseCode: "CS 4347", memberIds: [unsharedId, blockedId] },
      db,
    );
    const res = await createStudyProposal(
      ownerId,
      group.id,
      { durationMinutes: 60, lookaheadDays: 2 },
      { db, now: new Date("2027-01-19T14:00:00Z") },
    );

    // Only ownerId is eligible — neither unsharedId nor blockedId had their calendar queried!
    expect(res.totalMemberCount).toBe(3);
    expect(res.eligibleMemberCount).toBe(1);

    const payload = JSON.stringify(res);
    expect(payload).not.toContain(SENSITIVE_TITLE);
    expect(payload).not.toContain(SENSITIVE_DESC);
    expect(payload).not.toContain(SENSITIVE_URL);
  });
});
