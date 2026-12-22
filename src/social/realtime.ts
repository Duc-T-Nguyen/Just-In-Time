/**
 * In-process real-time pub/sub bus powering SSE delivery for direct/group
 * messages and live activity_stream updates.
 *
 * Cached on globalThis so Next.js dev hot-reloads share a single bus instance.
 */

export type RealtimeEvent =
  | {
      type: "message";
      data: {
        id: string;
        senderId: string;
        senderDisplayName: string;
        senderHandle: string;
        recipientId: string | null;
        groupId: string | null;
        body: string;
        createdAt: string;
      };
    }
  | {
      type: "activity";
      data: {
        category: string;
        actorId: string | null;
        payload: Record<string, unknown>;
        createdAt: string;
      };
    };

export type RealtimeListener = (event: RealtimeEvent) => void;

type BusState = {
  listeners: Map<string, Set<RealtimeListener>>;
};

const globalForBus = globalThis as unknown as { __jitRealtimeBus?: BusState };

const bus: BusState =
  globalForBus.__jitRealtimeBus ?? (globalForBus.__jitRealtimeBus = { listeners: new Map() });

/** Subscribe a user's SSE stream; returns an unsubscribe callback. */
export function subscribeUserEvents(userId: string, listener: RealtimeListener): () => void {
  let set = bus.listeners.get(userId);
  if (!set) {
    set = new Set();
    bus.listeners.set(userId, set);
  }
  set.add(listener);

  return () => {
    const current = bus.listeners.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) bus.listeners.delete(userId);
  };
}

/** Deliver an event to every active subscriber for the given user IDs. */
export function publishToUsers(userIds: Iterable<string>, event: RealtimeEvent): number {
  let delivered = 0;
  for (const userId of new Set(userIds)) {
    const set = bus.listeners.get(userId);
    if (!set) continue;
    for (const listener of set) {
      try {
        listener(event);
        delivered++;
      } catch {
        // Ignore broken stream listeners; cleanup runs on stream cancel.
      }
    }
  }
  return delivered;
}
