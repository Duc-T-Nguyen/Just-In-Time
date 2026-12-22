import { and, desc, eq, inArray, or } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { activityStream, connections, users, type Connection } from "@/db/schema";
import { PeerNotFoundError, SocialForbiddenError } from "./peers-service";
import { publishToUsers } from "./realtime";
import type { RequestConnectionInput, UpdateConnectionInput } from "./validation";

export class ConnectionNotFoundError extends Error {
  constructor() {
    super("Connection not found");
  }
}

export class ConnectionConflictError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class InvalidConnectionActionError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export type ConnectionWithPeer = Connection & {
  direction: "incoming" | "outgoing";
  peer: {
    id: string;
    displayName: string;
    handle: string;
    university: string | null;
    timezone: string;
    avatarUrl: string | null;
  };
};

export async function listConnections(
  userId: string,
  database: Database = defaultDb,
): Promise<ConnectionWithPeer[]> {
  const rows = await database
    .select()
    .from(connections)
    .where(or(eq(connections.requesterId, userId), eq(connections.addresseeId, userId)))
    .orderBy(desc(connections.updatedAt));

  // Do not expose blocks initiated by the other user as active connections.
  const visible = rows.filter((c) => !(c.status === "blocked" && c.requesterId !== userId));
  if (visible.length === 0) return [];

  const peerIds = [
    ...new Set(visible.map((c) => (c.requesterId === userId ? c.addresseeId : c.requesterId))),
  ];
  const peerRows = await database
    .select({
      id: users.id,
      displayName: users.displayName,
      handle: users.handle,
      university: users.university,
      timezone: users.timezone,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(inArray(users.id, peerIds));
  const peerMap = new Map(peerRows.map((p) => [p.id, p]));

  return visible
    .map((c) => {
      const peerId = c.requesterId === userId ? c.addresseeId : c.requesterId;
      const peer = peerMap.get(peerId);
      if (!peer) return null;
      return {
        ...c,
        direction: c.requesterId === userId ? ("outgoing" as const) : ("incoming" as const),
        peer,
      };
    })
    .filter((x): x is ConnectionWithPeer => x !== null);
}

export async function requestConnection(
  requesterId: string,
  input: RequestConnectionInput,
  database: Database = defaultDb,
): Promise<Connection> {
  if (requesterId === input.addresseeId) {
    throw new InvalidConnectionActionError("Cannot connect with yourself");
  }

  const [target] = await database
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.addresseeId))
    .limit(1);
  if (!target) throw new PeerNotFoundError();

  const [requester] = await database
    .select({ handle: users.handle, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, requesterId))
    .limit(1);

  const [existing] = await database
    .select()
    .from(connections)
    .where(
      or(
        and(
          eq(connections.requesterId, requesterId),
          eq(connections.addresseeId, input.addresseeId),
        ),
        and(
          eq(connections.requesterId, input.addresseeId),
          eq(connections.addresseeId, requesterId),
        ),
      ),
    )
    .limit(1);

  const now = new Date();
  let conn: Connection;

  if (existing) {
    if (existing.status === "blocked") {
      throw new SocialForbiddenError("Cannot send a connection request to this user");
    }
    if (existing.status === "accepted") {
      throw new ConnectionConflictError("Already connected with this user");
    }
    if (existing.status === "pending") {
      throw new ConnectionConflictError("A connection request is already pending");
    }
    // Re-requesting after a previous decline
    const [updated] = await database
      .update(connections)
      .set({
        requesterId,
        addresseeId: input.addresseeId,
        status: "pending",
        shareAvailability: input.shareAvailability ?? false,
        updatedAt: now,
      })
      .where(eq(connections.id, existing.id))
      .returning();
    if (!updated) throw new Error("Failed to update connection");
    conn = updated;
  } else {
    const [created] = await database
      .insert(connections)
      .values({
        requesterId,
        addresseeId: input.addresseeId,
        status: "pending",
        shareAvailability: input.shareAvailability ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) throw new Error("Failed to create connection");
    conn = created;
  }

  const payload = {
    connectionId: conn.id,
    status: "pending",
    fromHandle: requester?.handle ?? null,
    fromName: requester?.displayName ?? null,
  };
  await database.insert(activityStream).values({
    userId: input.addresseeId,
    actorId: requesterId,
    category: "connection",
    payload,
    createdAt: now,
  });
  publishToUsers([input.addresseeId], {
    type: "activity",
    data: { category: "connection", actorId: requesterId, payload, createdAt: now.toISOString() },
  });

  return conn;
}

export async function updateConnection(
  userId: string,
  connectionId: string,
  input: UpdateConnectionInput,
  database: Database = defaultDb,
): Promise<Connection> {
  const [conn] = await database
    .select()
    .from(connections)
    .where(eq(connections.id, connectionId))
    .limit(1);
  if (!conn) throw new ConnectionNotFoundError();

  const isRequester = conn.requesterId === userId;
  const isAddressee = conn.addresseeId === userId;
  if (!isRequester && !isAddressee) {
    throw new SocialForbiddenError("You are not part of this connection");
  }

  const now = new Date();
  const otherId = isRequester ? conn.addresseeId : conn.requesterId;

  switch (input.action) {
    case "accept": {
      if (!isAddressee) {
        throw new SocialForbiddenError("Only the addressee can accept a connection request");
      }
      if (conn.status !== "pending") {
        throw new InvalidConnectionActionError(`Cannot accept a ${conn.status} connection`);
      }
      const [updated] = await database
        .update(connections)
        .set({
          status: "accepted",
          ...(input.shareAvailability !== undefined
            ? { shareAvailability: input.shareAvailability }
            : {}),
          updatedAt: now,
        })
        .where(eq(connections.id, conn.id))
        .returning();

      const payload = { connectionId: conn.id, status: "accepted" };
      await database.insert(activityStream).values({
        userId: conn.requesterId,
        actorId: userId,
        category: "connection",
        payload,
        createdAt: now,
      });
      publishToUsers([conn.requesterId], {
        type: "activity",
        data: { category: "connection", actorId: userId, payload, createdAt: now.toISOString() },
      });
      return updated ?? { ...conn, status: "accepted" };
    }

    case "decline": {
      if (!isAddressee) {
        throw new SocialForbiddenError("Only the addressee can decline a connection request");
      }
      if (conn.status !== "pending") {
        throw new InvalidConnectionActionError(`Cannot decline a ${conn.status} connection`);
      }
      const [updated] = await database
        .update(connections)
        .set({ status: "declined", shareAvailability: false, updatedAt: now })
        .where(eq(connections.id, conn.id))
        .returning();
      return updated ?? { ...conn, status: "declined", shareAvailability: false };
    }

    case "block": {
      const [updated] = await database
        .update(connections)
        .set({
          requesterId: userId,
          addresseeId: otherId,
          status: "blocked",
          shareAvailability: false,
          updatedAt: now,
        })
        .where(eq(connections.id, conn.id))
        .returning();
      return updated ?? { ...conn, status: "blocked", shareAvailability: false };
    }

    case "toggle_availability": {
      if (conn.status !== "accepted") {
        throw new SocialForbiddenError(
          "Availability sharing can only be toggled on accepted connections",
        );
      }
      const next = input.shareAvailability ?? !conn.shareAvailability;
      const [updated] = await database
        .update(connections)
        .set({ shareAvailability: next, updatedAt: now })
        .where(eq(connections.id, conn.id))
        .returning();
      return updated ?? { ...conn, shareAvailability: next };
    }
  }
}
