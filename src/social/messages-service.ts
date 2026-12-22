import { and, asc, eq, or } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { connections, messages, studyGroupMembers, users } from "@/db/schema";
import { isGroupMember } from "@/scheduler/groups-service";
import { SocialForbiddenError } from "./peers-service";
import { publishToUsers } from "./realtime";
import type { ListMessagesQuery, SendMessageInput } from "./validation";

export type MessageWithSender = {
  id: string;
  senderId: string;
  senderDisplayName: string;
  senderHandle: string;
  recipientId: string | null;
  groupId: string | null;
  body: string;
  createdAt: Date;
  readAt: Date | null;
};

/** Verify that `userA` and `userB` have an accepted (non-blocked) connection. */
async function assertAcceptedConnection(
  userA: string,
  userB: string,
  database: Database,
): Promise<void> {
  const [conn] = await database
    .select({ status: connections.status })
    .from(connections)
    .where(
      or(
        and(eq(connections.requesterId, userA), eq(connections.addresseeId, userB)),
        and(eq(connections.requesterId, userB), eq(connections.addresseeId, userA)),
      ),
    )
    .limit(1);

  if (!conn || conn.status !== "accepted") {
    throw new SocialForbiddenError(
      "Direct messaging is only permitted between accepted, non-blocked connections",
    );
  }
}

export async function listMessages(
  userId: string,
  query: ListMessagesQuery,
  database: Database = defaultDb,
): Promise<MessageWithSender[]> {
  if (query.peerId) {
    await assertAcceptedConnection(userId, query.peerId, database);
    const rows = await database
      .select({
        id: messages.id,
        senderId: messages.senderId,
        senderDisplayName: users.displayName,
        senderHandle: users.handle,
        recipientId: messages.recipientId,
        groupId: messages.groupId,
        body: messages.body,
        createdAt: messages.createdAt,
        readAt: messages.readAt,
      })
      .from(messages)
      .innerJoin(users, eq(users.id, messages.senderId))
      .where(
        or(
          and(eq(messages.senderId, userId), eq(messages.recipientId, query.peerId)),
          and(eq(messages.senderId, query.peerId), eq(messages.recipientId, userId)),
        ),
      )
      .orderBy(asc(messages.createdAt))
      .limit(query.limit);
    return rows;
  }

  if (query.groupId) {
    const member = await isGroupMember(userId, query.groupId, database);
    if (!member) {
      throw new SocialForbiddenError("You must be a member of this study group to read messages");
    }
    const rows = await database
      .select({
        id: messages.id,
        senderId: messages.senderId,
        senderDisplayName: users.displayName,
        senderHandle: users.handle,
        recipientId: messages.recipientId,
        groupId: messages.groupId,
        body: messages.body,
        createdAt: messages.createdAt,
        readAt: messages.readAt,
      })
      .from(messages)
      .innerJoin(users, eq(users.id, messages.senderId))
      .where(eq(messages.groupId, query.groupId))
      .orderBy(asc(messages.createdAt))
      .limit(query.limit);
    return rows;
  }

  return [];
}

export async function sendMessage(
  senderId: string,
  input: SendMessageInput,
  database: Database = defaultDb,
): Promise<MessageWithSender> {
  let targetUserIds: string[] = [];

  if (input.recipientId) {
    if (input.recipientId === senderId) {
      throw new SocialForbiddenError("Cannot send a direct message to yourself");
    }
    await assertAcceptedConnection(senderId, input.recipientId, database);
    targetUserIds = [senderId, input.recipientId];
  } else if (input.groupId) {
    const member = await isGroupMember(senderId, input.groupId, database);
    if (!member) {
      throw new SocialForbiddenError("You must be a member of this study group to send messages");
    }
    const members = await database
      .select({ userId: studyGroupMembers.userId })
      .from(studyGroupMembers)
      .where(eq(studyGroupMembers.groupId, input.groupId));
    targetUserIds = members.map((m) => m.userId);
  }

  const [sender] = await database
    .select({ displayName: users.displayName, handle: users.handle })
    .from(users)
    .where(eq(users.id, senderId))
    .limit(1);

  const [created] = await database
    .insert(messages)
    .values({
      senderId,
      recipientId: input.recipientId ?? null,
      groupId: input.groupId ?? null,
      body: input.body,
    })
    .returning();
  if (!created) throw new Error("Failed to persist message");

  const enriched: MessageWithSender = {
    id: created.id,
    senderId: created.senderId,
    senderDisplayName: sender?.displayName ?? "Unknown",
    senderHandle: sender?.handle ?? "unknown",
    recipientId: created.recipientId,
    groupId: created.groupId,
    body: created.body,
    createdAt: created.createdAt,
    readAt: created.readAt,
  };

  // Deliver in real time via SSE bus to all participating users.
  publishToUsers(targetUserIds, {
    type: "message",
    data: {
      id: enriched.id,
      senderId: enriched.senderId,
      senderDisplayName: enriched.senderDisplayName,
      senderHandle: enriched.senderHandle,
      recipientId: enriched.recipientId,
      groupId: enriched.groupId,
      body: enriched.body,
      createdAt: enriched.createdAt.toISOString(),
    },
  });

  return enriched;
}
