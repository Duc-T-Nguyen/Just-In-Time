import { and, eq, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { activityStream, connections, users } from "@/db/schema";
import { publishToUsers } from "./realtime";

/**
 * Surface opted-in peer events (e.g. new study group, active study proposal)
 * into accepted connections' unified `activity_stream`.
 *
 * Strictly gated by `actor.privacySettings.shareActivity === true`.
 */
export async function fanOutOptedInPeerActivity(
  database: Database,
  params: {
    actorId: string;
    category: "study_proposal";
    payload: Record<string, unknown>;
    excludeUserIds?: string[];
    now?: Date;
  },
): Promise<number> {
  const [actor] = await database
    .select({
      displayName: users.displayName,
      handle: users.handle,
      privacySettings: users.privacySettings,
    })
    .from(users)
    .where(eq(users.id, params.actorId))
    .limit(1);

  if (!actor || actor.privacySettings?.shareActivity !== true) {
    return 0;
  }

  const accepted = await database
    .select({ requesterId: connections.requesterId, addresseeId: connections.addresseeId })
    .from(connections)
    .where(
      and(
        eq(connections.status, "accepted"),
        or(
          eq(connections.requesterId, params.actorId),
          eq(connections.addresseeId, params.actorId),
        ),
      ),
    );

  const exclude = new Set([params.actorId, ...(params.excludeUserIds ?? [])]);
  const recipients = accepted
    .map((c) => (c.requesterId === params.actorId ? c.addresseeId : c.requesterId))
    .filter((id) => !exclude.has(id));

  if (recipients.length === 0) return 0;

  const now = params.now ?? new Date();
  const payload = {
    ...params.payload,
    peerEvent: true,
    actorDisplayName: actor.displayName,
    actorHandle: actor.handle,
  };

  await database.insert(activityStream).values(
    recipients.map((userId) => ({
      userId,
      actorId: params.actorId,
      category: params.category,
      payload,
      createdAt: now,
    })),
  );

  publishToUsers(recipients, {
    type: "activity",
    data: {
      category: params.category,
      actorId: params.actorId,
      payload,
      createdAt: now.toISOString(),
    },
  });

  return recipients.length;
}
