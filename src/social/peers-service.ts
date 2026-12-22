import { and, eq, gte, inArray, lte, ne, or } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { connections, events, studyGroupMembers, studyGroups, users } from "@/db/schema";

export class SocialForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
  }
}

export class PeerNotFoundError extends Error {
  constructor() {
    super("User not found");
  }
}

export type PeerSearchResult = {
  id: string;
  displayName: string;
  handle: string;
  university: string | null;
  timezone: string;
  avatarUrl: string | null;
  courses: string[];
  connection: {
    id: string;
    status: "pending" | "accepted" | "declined";
    direction: "incoming" | "outgoing";
    shareAvailability: boolean;
  } | null;
};

/**
 * Search discoverable peers by `display_name`, `handle`, or `course_code`.
 * Excludes the requesting user and any user with a `blocked` connection in either direction.
 */
export async function searchPeers(
  userId: string,
  query: string,
  limit = 20,
  database: Database = defaultDb,
): Promise<PeerSearchResult[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  // Load all connections involving `userId` to filter blocked peers & attach status.
  const myConns = await database
    .select()
    .from(connections)
    .where(or(eq(connections.requesterId, userId), eq(connections.addresseeId, userId)));

  const blockedIds = new Set<string>();
  const connByPeer = new Map<
    string,
    {
      id: string;
      status: "pending" | "accepted" | "declined";
      direction: "incoming" | "outgoing";
      shareAvailability: boolean;
    }
  >();

  for (const c of myConns) {
    const peerId = c.requesterId === userId ? c.addresseeId : c.requesterId;
    if (c.status === "blocked") {
      blockedIds.add(peerId);
    } else {
      connByPeer.set(peerId, {
        id: c.id,
        status: c.status,
        direction: c.requesterId === userId ? "outgoing" : "incoming",
        shareAvailability: c.shareAvailability,
      });
    }
  }

  // Load candidate users (excluding self) + their study group course codes.
  const allCandidates = await database
    .select({
      id: users.id,
      displayName: users.displayName,
      handle: users.handle,
      university: users.university,
      timezone: users.timezone,
      avatarUrl: users.avatarUrl,
      privacySettings: users.privacySettings,
    })
    .from(users)
    .where(ne(users.id, userId));

  const candidateIds = allCandidates
    .filter((u) => !blockedIds.has(u.id))
    .filter((u) => u.privacySettings?.discoverable !== false || connByPeer.has(u.id))
    .map((u) => u.id);

  if (candidateIds.length === 0) return [];

  const groupCourseRows = await database
    .select({
      userId: studyGroupMembers.userId,
      courseCode: studyGroups.courseCode,
    })
    .from(studyGroupMembers)
    .innerJoin(studyGroups, eq(studyGroups.id, studyGroupMembers.groupId))
    .where(inArray(studyGroupMembers.userId, candidateIds));

  const coursesByUser = new Map<string, Set<string>>();
  for (const row of groupCourseRows) {
    if (!row.courseCode) continue;
    const set = coursesByUser.get(row.userId) ?? new Set<string>();
    set.add(row.courseCode);
    coursesByUser.set(row.userId, set);
  }

  const results: PeerSearchResult[] = [];
  for (const u of allCandidates) {
    if (blockedIds.has(u.id)) continue;
    if (u.privacySettings?.discoverable === false && !connByPeer.has(u.id)) continue;

    const courses = [...(coursesByUser.get(u.id) ?? [])];
    const matchesName = u.displayName.toLowerCase().includes(needle);
    const matchesHandle = u.handle.toLowerCase().includes(needle);
    const matchesCourse = courses.some((c) => c.toLowerCase().includes(needle));

    if (!matchesName && !matchesHandle && !matchesCourse) continue;

    results.push({
      id: u.id,
      displayName: u.displayName,
      handle: u.handle,
      university: u.university,
      timezone: u.timezone,
      avatarUrl: u.avatarUrl,
      courses,
      connection: connByPeer.get(u.id) ?? null,
    });
    if (results.length >= limit) break;
  }

  return results;
}

export type PeerAvailabilityResponse = {
  peerId: string;
  timezone: string;
  busy: Array<{ start: string; end: string }>;
};

/**
 * Return ONLY anonymous busy intervals (`start`, `end`) for a connected peer
 * who has opted into `share_availability = true`.
 *
 * Enforces `403` (SocialForbiddenError) for blocked, unapproved, non-connected,
 * or non-sharing peers. Never selects or returns titles, descriptions, or URLs.
 */
export async function getPeerAvailability(
  requesterId: string,
  peerId: string,
  range: { from?: Date; to?: Date } = {},
  database: Database = defaultDb,
): Promise<PeerAvailabilityResponse> {
  const [peer] = await database
    .select({ id: users.id, timezone: users.timezone })
    .from(users)
    .where(eq(users.id, peerId))
    .limit(1);
  if (!peer) throw new PeerNotFoundError();

  if (requesterId !== peerId) {
    const [conn] = await database
      .select()
      .from(connections)
      .where(
        or(
          and(eq(connections.requesterId, requesterId), eq(connections.addresseeId, peerId)),
          and(eq(connections.requesterId, peerId), eq(connections.addresseeId, requesterId)),
        ),
      )
      .limit(1);

    if (!conn || conn.status !== "accepted" || !conn.shareAvailability) {
      throw new SocialForbiddenError(
        "Availability is only accessible for accepted connections with sharing enabled",
      );
    }
  }

  const now = new Date();
  const from = range.from ?? now;
  const to = range.to ?? new Date(from.getTime() + 7 * 24 * 3600_000);

  // PRIVACY: Select ONLY startAt and endAt.
  const rows = await database
    .select({ startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(
      and(
        eq(events.userId, peerId),
        eq(events.status, "scheduled"),
        eq(events.isAllDay, false),
        gte(events.endAt, from),
        lte(events.startAt, to),
      ),
    );

  return {
    peerId: peer.id,
    timezone: peer.timezone,
    busy: rows
      .filter((r) => r.endAt > r.startAt)
      .map((r) => ({ start: r.startAt.toISOString(), end: r.endAt.toISOString() })),
  };
}
