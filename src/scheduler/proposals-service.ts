import { and, desc, eq, gte, inArray, lte, or } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import {
  activityStream,
  connections,
  events,
  studyGroupMembers,
  studyGroups,
  studyProposals,
  studyProposalVotes,
  users,
  type StudyProposal,
  type StudyProposalVote,
  type TimeWindow,
} from "@/db/schema";
import { runOrchestratorForUser } from "@/orchestrator/engine";
import {
  findCandidateWindows,
  type BusyInterval,
  type MemberAvailabilityInput,
} from "./availability";
import { GroupForbiddenError, GroupNotFoundError, isGroupMember } from "./groups-service";
import type { ConfirmProposalInput, CreateProposalInput, VoteProposalInput } from "./validation";
import { fanOutOptedInPeerActivity } from "@/social/peer-activity";

export type StudyProposalWithVotes = StudyProposal & {
  votes: Array<Pick<StudyProposalVote, "userId" | "windowIndex" | "decision" | "updatedAt">>;
};

export class ProposalNotFoundError extends Error {
  constructor() {
    super("Study proposal not found");
  }
}

export class ProposalClosedError extends Error {
  constructor(status: string) {
    super(`Study proposal is already ${status}`);
  }
}

export class InvalidWindowIndexError extends Error {
  constructor() {
    super("Selected candidate window index is out of range");
  }
}

export class ProposalVetoedError extends Error {
  constructor() {
    super("Cannot confirm a candidate window that has been vetoed by a group member");
  }
}

/**
 * Resolve which members of a study group share availability with `requesterId`.
 *
 * Privacy by Default:
 *  - Requester's own calendar is always included.
 *  - Any peer with a `blocked` connection is excluded.
 *  - If a connection row exists between requester and peer, peer is included
 *    ONLY when `status === "accepted"` AND `shareAvailability === true`.
 *  - If no connection row exists, peer is included ONLY when their
 *    `privacySettings.shareAvailabilityByDefault === true` (defaults to false).
 */
async function resolveEligibleMembers(
  requesterId: string,
  groupId: string,
  database: Database,
): Promise<{
  allMemberIds: string[];
  eligible: Array<{ userId: string; timezone: string }>;
}> {
  const memberRows = await database
    .select({
      userId: users.id,
      timezone: users.timezone,
      privacySettings: users.privacySettings,
    })
    .from(studyGroupMembers)
    .innerJoin(users, eq(users.id, studyGroupMembers.userId))
    .where(eq(studyGroupMembers.groupId, groupId));

  const allMemberIds = memberRows.map((m) => m.userId);
  const peerIds = allMemberIds.filter((id) => id !== requesterId);

  const connMap = new Map<string, { status: string; shareAvailability: boolean }>();
  if (peerIds.length > 0) {
    const connRows = await database
      .select({
        requesterId: connections.requesterId,
        addresseeId: connections.addresseeId,
        status: connections.status,
        shareAvailability: connections.shareAvailability,
      })
      .from(connections)
      .where(
        or(
          and(eq(connections.requesterId, requesterId), inArray(connections.addresseeId, peerIds)),
          and(eq(connections.addresseeId, requesterId), inArray(connections.requesterId, peerIds)),
        ),
      );
    for (const c of connRows) {
      const peerId = c.requesterId === requesterId ? c.addresseeId : c.requesterId;
      connMap.set(peerId, { status: c.status, shareAvailability: c.shareAvailability });
    }
  }

  const eligible: Array<{ userId: string; timezone: string }> = [];
  for (const m of memberRows) {
    if (m.userId === requesterId) {
      eligible.push({ userId: m.userId, timezone: m.timezone });
      continue;
    }
    const conn = connMap.get(m.userId);
    if (conn) {
      if (conn.status === "accepted" && conn.shareAvailability) {
        eligible.push({ userId: m.userId, timezone: m.timezone });
      }
    } else if (m.privacySettings?.shareAvailabilityByDefault === true) {
      eligible.push({ userId: m.userId, timezone: m.timezone });
    }
  }

  return { allMemberIds, eligible };
}

export async function listGroupProposals(
  userId: string,
  groupId: string,
  database: Database = defaultDb,
): Promise<StudyProposalWithVotes[]> {
  if (!(await isGroupMember(userId, groupId, database))) {
    throw new GroupForbiddenError();
  }

  const proposals = await database
    .select()
    .from(studyProposals)
    .where(eq(studyProposals.groupId, groupId))
    .orderBy(desc(studyProposals.createdAt));

  if (proposals.length === 0) return [];
  const proposalIds = proposals.map((p) => p.id);

  const votes = await database
    .select({
      proposalId: studyProposalVotes.proposalId,
      userId: studyProposalVotes.userId,
      windowIndex: studyProposalVotes.windowIndex,
      decision: studyProposalVotes.decision,
      updatedAt: studyProposalVotes.updatedAt,
    })
    .from(studyProposalVotes)
    .where(inArray(studyProposalVotes.proposalId, proposalIds));

  const byProposal = new Map<string, StudyProposalWithVotes["votes"]>();
  for (const v of votes) {
    const list = byProposal.get(v.proposalId) ?? [];
    list.push({
      userId: v.userId,
      windowIndex: v.windowIndex,
      decision: v.decision,
      updatedAt: v.updatedAt,
    });
    byProposal.set(v.proposalId, list);
  }

  return proposals.map((p) => ({ ...p, votes: byProposal.get(p.id) ?? [] }));
}

export type CreateProposalResult = {
  proposal: StudyProposalWithVotes;
  eligibleMemberCount: number;
  totalMemberCount: number;
};

/**
 * Generate top 3 conflict-free candidate windows across eligible members and
 * create an open `study_proposals` record.
 *
 * Privacy guarantee: ONLY busy/free intervals are queried from `events` —
 * never titles, descriptions, or source URLs.
 * User Autonomy Gate: writes ZERO events to any user's calendar.
 */
export async function createStudyProposal(
  userId: string,
  groupId: string,
  input: Partial<CreateProposalInput> = {},
  opts: { db?: Database; now?: Date } = {},
): Promise<CreateProposalResult> {
  const database = opts.db ?? defaultDb;
  const now = opts.now ?? new Date();

  const [group] = await database
    .select()
    .from(studyGroups)
    .where(eq(studyGroups.id, groupId))
    .limit(1);
  if (!group) throw new GroupNotFoundError();
  if (!(await isGroupMember(userId, groupId, database))) throw new GroupForbiddenError();

  const durationMinutes = input.durationMinutes ?? 90;
  const lookaheadDays = input.lookaheadDays ?? 7;
  const rangeStart = now;
  const rangeEnd = new Date(now.getTime() + lookaheadDays * 24 * 3600_000);

  const { allMemberIds, eligible } = await resolveEligibleMembers(userId, groupId, database);
  const eligibleIds = eligible.map((m) => m.userId);

  // PRIVACY: Select ONLY startAt, endAt, and eventType — never title, description, or sourceUrl.
  const busyRows =
    eligibleIds.length > 0
      ? await database
          .select({
            userId: events.userId,
            startAt: events.startAt,
            endAt: events.endAt,
            eventType: events.eventType,
          })
          .from(events)
          .where(
            and(
              inArray(events.userId, eligibleIds),
              eq(events.status, "scheduled"),
              eq(events.isAllDay, false),
              gte(events.endAt, rangeStart),
              lte(events.startAt, rangeEnd),
            ),
          )
      : [];

  const busyByUser = new Map<string, BusyInterval[]>();
  for (const row of busyRows) {
    // Ignore zero-duration point deadlines for busy-block overlap.
    if (row.endAt <= row.startAt) continue;
    const list = busyByUser.get(row.userId) ?? [];
    list.push({
      startAt: row.startAt,
      endAt: row.endAt,
      isAcademic: row.eventType === "class" || row.eventType === "exam",
    });
    busyByUser.set(row.userId, list);
  }

  const memberInputs: MemberAvailabilityInput[] = eligible.map((m) => ({
    userId: m.userId,
    timezone: m.timezone,
    busy: busyByUser.get(m.userId) ?? [],
  }));

  const candidateWindows: TimeWindow[] = findCandidateWindows(memberInputs, {
    rangeStart,
    rangeEnd,
    durationMinutes,
    preferredStartHour: input.preferredStartHour ?? 9,
    preferredEndHour: input.preferredEndHour ?? 21,
    topN: 3,
  });

  const created = await database.transaction(async (tx) => {
    const [proposal] = await tx
      .insert(studyProposals)
      .values({
        groupId: group.id,
        proposerId: userId,
        candidateWindows,
        status: "open",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!proposal) throw new Error("Failed to create study proposal");

    const otherMembers = allMemberIds.filter((id) => id !== userId);
    if (otherMembers.length > 0) {
      await tx.insert(activityStream).values(
        otherMembers.map((memberId) => ({
          userId: memberId,
          actorId: userId,
          category: "study_invite" as const,
          payload: {
            groupId: group.id,
            groupName: group.name,
            proposalId: proposal.id,
            candidateCount: candidateWindows.length,
          },
          createdAt: now,
        })),
      );
    }

    return proposal;
  });

  // Surface opted-in peer event (active study proposal) to accepted connections outside the group.
  await fanOutOptedInPeerActivity(database, {
    actorId: userId,
    category: "study_proposal",
    payload: {
      eventKind: "active_study_proposal",
      groupId: group.id,
      groupName: group.name,
      proposalId: created.id,
      candidateCount: candidateWindows.length,
    },
    excludeUserIds: allMemberIds,
    now,
  });

  return {
    proposal: { ...created, votes: [] },
    eligibleMemberCount: eligible.length,
    totalMemberCount: allMemberIds.length,
  };
}

export async function voteStudyProposal(
  userId: string,
  proposalId: string,
  input: VoteProposalInput,
  database: Database = defaultDb,
): Promise<StudyProposalWithVotes> {
  const [proposal] = await database
    .select()
    .from(studyProposals)
    .where(eq(studyProposals.id, proposalId))
    .limit(1);
  if (!proposal) throw new ProposalNotFoundError();
  if (!(await isGroupMember(userId, proposal.groupId, database))) throw new GroupForbiddenError();
  if (proposal.status !== "open") throw new ProposalClosedError(proposal.status);
  if (input.windowIndex < 0 || input.windowIndex >= proposal.candidateWindows.length) {
    throw new InvalidWindowIndexError();
  }

  const now = new Date();
  await database
    .insert(studyProposalVotes)
    .values({
      proposalId: proposal.id,
      userId,
      windowIndex: input.windowIndex,
      decision: input.decision,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [studyProposalVotes.proposalId, studyProposalVotes.userId],
      set: {
        windowIndex: input.windowIndex,
        decision: input.decision,
        updatedAt: now,
      },
    });

  const votes = await database
    .select({
      userId: studyProposalVotes.userId,
      windowIndex: studyProposalVotes.windowIndex,
      decision: studyProposalVotes.decision,
      updatedAt: studyProposalVotes.updatedAt,
    })
    .from(studyProposalVotes)
    .where(eq(studyProposalVotes.proposalId, proposal.id));

  return { ...proposal, votes };
}

/**
 * Confirm a study proposal and write the final `study_session` event ONLY to
 * each consenting user's calendar (the confirming user + members who approved).
 */
export async function confirmStudyProposal(
  userId: string,
  proposalId: string,
  input: ConfirmProposalInput,
  opts: { db?: Database; now?: Date } = {},
): Promise<{ proposal: StudyProposal; createdEventUserIds: string[] }> {
  const database = opts.db ?? defaultDb;
  const now = opts.now ?? new Date();

  const [proposal] = await database
    .select()
    .from(studyProposals)
    .where(eq(studyProposals.id, proposalId))
    .limit(1);
  if (!proposal) throw new ProposalNotFoundError();
  if (!(await isGroupMember(userId, proposal.groupId, database))) throw new GroupForbiddenError();
  if (proposal.status !== "open") throw new ProposalClosedError(proposal.status);

  const selected = proposal.candidateWindows[input.windowIndex];
  if (!selected) throw new InvalidWindowIndexError();

  const votes = await database
    .select()
    .from(studyProposalVotes)
    .where(eq(studyProposalVotes.proposalId, proposal.id));

  const hasVeto = votes.some((v) => v.decision === "veto" && v.windowIndex === input.windowIndex);
  if (hasVeto) throw new ProposalVetoedError();

  const [group] = await database
    .select()
    .from(studyGroups)
    .where(eq(studyGroups.id, proposal.groupId))
    .limit(1);
  if (!group) throw new GroupNotFoundError();

  // Only consenting users receive the study_session on their personal calendar:
  // the confirming member plus any member who explicitly voted "approve".
  const consentingIds = new Set<string>([userId]);
  for (const v of votes) {
    if (v.decision === "approve") consentingIds.add(v.userId);
  }
  const createdEventUserIds = [...consentingIds];

  const confirmed = await database.transaction(async (tx) => {
    const [updated] = await tx
      .update(studyProposals)
      .set({
        status: "confirmed",
        selectedWindow: selected,
        updatedAt: now,
      })
      .where(eq(studyProposals.id, proposal.id))
      .returning();

    const startAt = new Date(selected.start);
    const endAt = new Date(selected.end);
    const title = group.courseCode
      ? `${group.courseCode}: ${group.name} Study Session`
      : `${group.name} Study Session`;

    await tx.insert(events).values(
      createdEventUserIds.map((uid) => ({
        userId: uid,
        sourceId: null,
        externalUid: null,
        title,
        description: `Confirmed group study session for ${group.name}.`,
        startAt,
        endAt,
        isAllDay: false,
        eventType: "study_session" as const,
        status: "scheduled" as const,
        createdAt: now,
        updatedAt: now,
      })),
    );

    await tx.insert(activityStream).values(
      createdEventUserIds.map((uid) => ({
        userId: uid,
        actorId: userId,
        category: "study_proposal" as const,
        payload: {
          groupId: group.id,
          groupName: group.name,
          proposalId: proposal.id,
          status: "confirmed",
          start: selected.start,
          end: selected.end,
        },
        createdAt: now,
      })),
    );

    return updated ?? { ...proposal, status: "confirmed" as const, selectedWindow: selected };
  });

  // Re-run orchestrator for each consenting user so priorities & conflicts stay fresh.
  for (const uid of createdEventUserIds) {
    await runOrchestratorForUser(uid, { db: database, now });
  }

  return { proposal: confirmed, createdEventUserIds };
}
