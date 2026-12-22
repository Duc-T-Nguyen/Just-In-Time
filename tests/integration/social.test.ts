/**
 * Integration tests for Phase 6 (Peer Social Network):
 *  - Peer search by display_name, handle, and course_code
 *  - Connection lifecycle (request, accept, decline, block) & share_availability toggle
 *  - 1:1 and group messaging with real-time SSE bus delivery & DB persistence
 *  - Opted-in peer events surfaced in activity_stream
 *  - Blocked or unapproved users denied access to availability & messaging (SocialForbiddenError → 403)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import * as schema from "@/db/schema";
import { activityStream, events, users } from "@/db/schema";
import { createStudyGroup } from "@/scheduler";
import {
  getPeerAvailability,
  listConnections,
  listMessages,
  requestConnection,
  searchPeers,
  sendMessage,
  SocialForbiddenError,
  subscribeUserEvents,
  updateConnection,
  type RealtimeEvent,
} from "@/social";
import { migrateUp } from "../../scripts/migrate";

const testUrl = process.env.TEST_DATABASE_URL!;
const adminUrl = process.env.ADMIN_DATABASE_URL!;
const dbName = new URL(testUrl).pathname.slice(1);

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let aliceId: string;
let bobId: string;
let charlieId: string;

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

  const [alice, bob, charlie] = await db
    .insert(users)
    .values([
      {
        email: "alice@utdallas.edu",
        displayName: "Alice Chen",
        handle: "alice_c",
        university: "UT Dallas",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: true,
        },
        passwordHash: "x",
      },
      {
        email: "bob@utdallas.edu",
        displayName: "Bob Rivera",
        handle: "bob_r",
        university: "UT Dallas",
        timezone: "America/Chicago",
        privacySettings: {
          shareAvailabilityByDefault: false,
          discoverable: true,
          shareActivity: false,
        },
        passwordHash: "x",
      },
      {
        email: "charlie@utdallas.edu",
        displayName: "Charlie Park",
        handle: "charlie_p",
        university: "UT Dallas",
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
  aliceId = alice!.id;
  bobId = bob!.id;
  charlieId = charlie!.id;

  // Give Bob a private event to verify availability privacy + authorization
  const start = new Date(Date.now() + 3600_000);
  const end = new Date(start.getTime() + 3600_000);
  await db.insert(events).values({
    userId: bobId,
    title: "BOB_PRIVATE_EVENT_TITLE",
    description: "BOB_PRIVATE_NOTES",
    sourceUrl: "https://elearning.utdallas.edu/private/bob",
    startAt: start,
    endAt: end,
    eventType: "personal",
  });
});

afterAll(async () => {
  await pool?.end();
});

describe("Phase 6 peer social network integration", () => {
  it("supports peer search by name, handle, and course_code; connection lifecycle; availability toggle; and 403 guards", async () => {
    // Put Bob in a CS 4347 group so course_code search finds him
    const bobGroup = await createStudyGroup(
      bobId,
      { name: "Database Study Crew", courseCode: "CS 4347", memberIds: [] },
      db,
    );

    // Search by display_name, handle, and course_code
    expect((await searchPeers(aliceId, "Rivera", 10, db)).some((p) => p.id === bobId)).toBe(true);
    expect((await searchPeers(aliceId, "bob_r", 10, db)).some((p) => p.id === bobId)).toBe(true);
    expect((await searchPeers(aliceId, "CS 4347", 10, db)).some((p) => p.id === bobId)).toBe(true);

    // Unconnected Alice is denied Bob's availability and 1:1 messaging (403)
    await expect(getPeerAvailability(aliceId, bobId, {}, db)).rejects.toBeInstanceOf(
      SocialForbiddenError,
    );
    await expect(
      sendMessage(aliceId, { recipientId: bobId, body: "Hey before connecting" }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);
    // Non-member Alice is denied group messages (403)
    await expect(
      listMessages(aliceId, { groupId: bobGroup.id, limit: 20 }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);

    // Alice sends connection request to Bob → still pending → still denied availability & messaging
    const reqConn = await requestConnection(
      aliceId,
      { addresseeId: bobId, shareAvailability: false },
      db,
    );
    expect(reqConn.status).toBe("pending");
    await expect(
      sendMessage(aliceId, { recipientId: bobId, body: "Still pending" }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);

    // Bob accepts connection (availability still false by default)
    const accepted = await updateConnection(bobId, reqConn.id, { action: "accept" }, db);
    expect(accepted.status).toBe("accepted");
    expect(accepted.shareAvailability).toBe(false);

    // Availability still denied until toggled on
    await expect(getPeerAvailability(aliceId, bobId, {}, db)).rejects.toBeInstanceOf(
      SocialForbiddenError,
    );

    // Toggle availability sharing on → Alice can read ONLY anonymous busy intervals
    const toggled = await updateConnection(
      bobId,
      reqConn.id,
      { action: "toggle_availability", shareAvailability: true },
      db,
    );
    expect(toggled.shareAvailability).toBe(true);

    const avail = await getPeerAvailability(aliceId, bobId, {}, db);
    expect(avail.busy).toHaveLength(1);
    const serializedAvail = JSON.stringify(avail);
    expect(serializedAvail).not.toContain("BOB_PRIVATE_EVENT_TITLE");
    expect(serializedAvail).not.toContain("BOB_PRIVATE_NOTES");
    expect(serializedAvail).not.toContain("https://elearning.utdallas.edu/private/bob");

    // 1:1 Messaging delivers in real time via SSE bus AND persists in DB
    const received: RealtimeEvent[] = [];
    const unsub = subscribeUserEvents(bobId, (evt) => received.push(evt));
    const sent = await sendMessage(aliceId, { recipientId: bobId, body: "Ready for CS 4347?" }, db);
    unsub();

    expect(sent.body).toBe("Ready for CS 4347?");
    expect(received.some((e) => e.type === "message" && e.data.id === sent.id)).toBe(true);

    const persisted = await listMessages(bobId, { peerId: aliceId, limit: 20 }, db);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.body).toBe("Ready for CS 4347?");

    // Opted-in peer activity: Alice (shareActivity: true) creates a new study group → Bob sees it in activity_stream
    await createStudyGroup(
      aliceId,
      { name: "Algorithms Sprint", courseCode: "CS 3345", memberIds: [] },
      db,
    );
    const bobPeerActivity = await db
      .select()
      .from(activityStream)
      .where(and(eq(activityStream.userId, bobId), eq(activityStream.category, "study_proposal")));
    expect(bobPeerActivity.length).toBeGreaterThanOrEqual(1);

    // Blocking revokes messaging, availability, and peer search visibility
    await updateConnection(bobId, reqConn.id, { action: "block" }, db);
    await expect(getPeerAvailability(aliceId, bobId, {}, db)).rejects.toBeInstanceOf(
      SocialForbiddenError,
    );
    await expect(
      sendMessage(aliceId, { recipientId: bobId, body: "After block" }, db),
    ).rejects.toBeInstanceOf(SocialForbiddenError);
    expect((await searchPeers(aliceId, "bob_r", 10, db)).some((p) => p.id === bobId)).toBe(false);

    // Decline flow with Charlie
    const cReq = await requestConnection(
      aliceId,
      { addresseeId: charlieId, shareAvailability: false },
      db,
    );
    const declined = await updateConnection(charlieId, cReq.id, { action: "decline" }, db);
    expect(declined.status).toBe("declined");
    expect((await listConnections(aliceId, db)).length).toBeGreaterThanOrEqual(1);
  });
});
