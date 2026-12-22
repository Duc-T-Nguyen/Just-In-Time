import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import {
  activityStream,
  studyGroupMembers,
  studyGroups,
  users,
  type StudyGroup,
} from "@/db/schema";
import type { AddGroupMemberInput, CreateGroupInput } from "./validation";
import { fanOutOptedInPeerActivity } from "@/social/peer-activity";

export type GroupMemberSummary = {
  userId: string;
  displayName: string;
  handle: string;
  timezone: string;
  role: "owner" | "member";
};

export type StudyGroupWithMembers = StudyGroup & {
  members: GroupMemberSummary[];
};

export class GroupNotFoundError extends Error {
  constructor() {
    super("Study group not found");
  }
}

export class GroupForbiddenError extends Error {
  constructor(msg = "You are not a member of this study group") {
    super(msg);
  }
}

export class TargetUserNotFoundError extends Error {
  constructor() {
    super("User to invite was not found");
  }
}

export async function isGroupMember(
  userId: string,
  groupId: string,
  database: Database = defaultDb,
): Promise<boolean> {
  const [row] = await database
    .select({ userId: studyGroupMembers.userId })
    .from(studyGroupMembers)
    .where(and(eq(studyGroupMembers.groupId, groupId), eq(studyGroupMembers.userId, userId)))
    .limit(1);
  return Boolean(row);
}

export async function listStudyGroups(
  userId: string,
  database: Database = defaultDb,
): Promise<StudyGroupWithMembers[]> {
  const memberships = await database
    .select({ groupId: studyGroupMembers.groupId })
    .from(studyGroupMembers)
    .where(eq(studyGroupMembers.userId, userId));

  if (memberships.length === 0) return [];
  const groupIds = memberships.map((m) => m.groupId);

  const groups = await database
    .select()
    .from(studyGroups)
    .where(inArray(studyGroups.id, groupIds))
    .orderBy(desc(studyGroups.createdAt));

  const memberRows = await database
    .select({
      groupId: studyGroupMembers.groupId,
      userId: users.id,
      displayName: users.displayName,
      handle: users.handle,
      timezone: users.timezone,
      role: studyGroupMembers.role,
    })
    .from(studyGroupMembers)
    .innerJoin(users, eq(users.id, studyGroupMembers.userId))
    .where(inArray(studyGroupMembers.groupId, groupIds));

  const byGroup = new Map<string, GroupMemberSummary[]>();
  for (const r of memberRows) {
    const list = byGroup.get(r.groupId) ?? [];
    list.push({
      userId: r.userId,
      displayName: r.displayName,
      handle: r.handle,
      timezone: r.timezone,
      role: r.role,
    });
    byGroup.set(r.groupId, list);
  }

  return groups.map((g) => ({ ...g, members: byGroup.get(g.id) ?? [] }));
}

export async function createStudyGroup(
  creatorId: string,
  input: CreateGroupInput,
  database: Database = defaultDb,
): Promise<StudyGroupWithMembers> {
  const invitedIds = [...new Set(input.memberIds ?? [])].filter((id) => id !== creatorId);

  const group = await database.transaction(async (tx) => {
    const [created] = await tx
      .insert(studyGroups)
      .values({
        name: input.name,
        courseCode: input.courseCode ?? null,
        createdBy: creatorId,
      })
      .returning();
    if (!created) throw new Error("Failed to create study group");

    await tx
      .insert(studyGroupMembers)
      .values({ groupId: created.id, userId: creatorId, role: "owner" });

    if (invitedIds.length > 0) {
      const validUsers = await tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, invitedIds));

      if (validUsers.length > 0) {
        await tx
          .insert(studyGroupMembers)
          .values(
            validUsers.map((u) => ({
              groupId: created.id,
              userId: u.id,
              role: "member" as const,
            })),
          )
          .onConflictDoNothing();

        await tx.insert(activityStream).values(
          validUsers.map((u) => ({
            userId: u.id,
            actorId: creatorId,
            category: "study_invite" as const,
            payload: {
              groupId: created.id,
              groupName: created.name,
              courseCode: created.courseCode,
            },
          })),
        );
      }
    }

    return created;
  });

  // Surface opted-in peer event (new study group) to accepted connections not already invited.
  await fanOutOptedInPeerActivity(database, {
    actorId: creatorId,
    category: "study_proposal",
    payload: {
      eventKind: "new_study_group",
      groupId: group.id,
      groupName: group.name,
      courseCode: group.courseCode,
    },
    excludeUserIds: invitedIds,
  });

  const all = await listStudyGroups(creatorId, database);
  return all.find((g) => g.id === group.id) ?? { ...group, members: [] };
}

/**
 * Invite another user (by userId or handle) or self-join a study group.
 */
export async function addStudyGroupMember(
  actorId: string,
  groupId: string,
  input: AddGroupMemberInput,
  database: Database = defaultDb,
): Promise<{ groupId: string; userId: string; joined: boolean }> {
  const [group] = await database
    .select()
    .from(studyGroups)
    .where(eq(studyGroups.id, groupId))
    .limit(1);
  if (!group) throw new GroupNotFoundError();

  let targetUserId = actorId;
  const isInvitingOther = Boolean(input.userId || input.handle);

  if (isInvitingOther) {
    // Only existing members can invite other users.
    const actorIsMember = await isGroupMember(actorId, groupId, database);
    if (!actorIsMember) throw new GroupForbiddenError();

    if (input.userId) {
      const [u] = await database
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
      if (!u) throw new TargetUserNotFoundError();
      targetUserId = u.id;
    } else if (input.handle) {
      const [u] = await database
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.handle}) = ${input.handle.toLowerCase()}`)
        .limit(1);
      if (!u) throw new TargetUserNotFoundError();
      targetUserId = u.id;
    }
  }

  const inserted = await database
    .insert(studyGroupMembers)
    .values({ groupId, userId: targetUserId, role: "member" })
    .onConflictDoNothing()
    .returning({ userId: studyGroupMembers.userId });

  if (inserted.length > 0 && targetUserId !== actorId) {
    await database.insert(activityStream).values({
      userId: targetUserId,
      actorId,
      category: "study_invite",
      payload: {
        groupId: group.id,
        groupName: group.name,
        courseCode: group.courseCode,
      },
    });
  }

  return { groupId, userId: targetUserId, joined: inserted.length > 0 };
}
