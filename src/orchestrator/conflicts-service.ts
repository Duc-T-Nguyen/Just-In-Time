import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { conflicts, events, type Conflict, type Event } from "@/db/schema";
import { runOrchestratorForUser } from "./engine";

export type EventSummary = Pick<
  Event,
  "id" | "title" | "startAt" | "endAt" | "eventType" | "sourceUrl"
>;

export type ConflictWithEvents = Conflict & {
  eventA: EventSummary | null;
  eventB: EventSummary | null;
};

export class ConflictNotFoundError extends Error {
  constructor() {
    super("Conflict not found");
  }
}

export class ConflictAlreadyClosedError extends Error {
  constructor(state: string) {
    super(`Conflict is already ${state}`);
  }
}

export class ResolutionNotFoundError extends Error {
  constructor() {
    super("Proposed resolution not found on this conflict");
  }
}

export async function listConflicts(
  userId: string,
  state?: Conflict["state"],
  database: Database = defaultDb,
): Promise<ConflictWithEvents[]> {
  const rows = await database
    .select()
    .from(conflicts)
    .where(
      state
        ? and(eq(conflicts.userId, userId), eq(conflicts.state, state))
        : eq(conflicts.userId, userId),
    )
    .orderBy(desc(conflicts.createdAt));

  const eventIds = new Set<string>();
  for (const r of rows) {
    eventIds.add(r.eventAId);
    if (r.eventBId) eventIds.add(r.eventBId);
  }

  const eventMap = new Map<string, EventSummary>();
  if (eventIds.size > 0) {
    const evRows = await database
      .select({
        id: events.id,
        title: events.title,
        startAt: events.startAt,
        endAt: events.endAt,
        eventType: events.eventType,
        sourceUrl: events.sourceUrl,
      })
      .from(events)
      .where(and(eq(events.userId, userId), inArray(events.id, [...eventIds])));
    for (const ev of evRows) eventMap.set(ev.id, ev);
  }

  return rows.map((r) => ({
    ...r,
    eventA: eventMap.get(r.eventAId) ?? null,
    eventB: r.eventBId ? (eventMap.get(r.eventBId) ?? null) : null,
  }));
}

/**
 * Explicitly apply a user-selected resolution to an open conflict.
 * This is the ONLY place where a proposed resolution mutates an event.
 */
export async function applyConflictResolution(
  userId: string,
  conflictId: string,
  resolutionId: string,
  database: Database = defaultDb,
): Promise<{ conflict: Conflict; updatedEvent: Event | null }> {
  const [conflict] = await database
    .select()
    .from(conflicts)
    .where(and(eq(conflicts.id, conflictId), eq(conflicts.userId, userId)))
    .limit(1);

  if (!conflict) throw new ConflictNotFoundError();
  if (conflict.state !== "open") throw new ConflictAlreadyClosedError(conflict.state);

  const resolution = conflict.proposedResolutions.find((r) => r.id === resolutionId);
  if (!resolution) throw new ResolutionNotFoundError();

  const now = new Date();
  const result = await database.transaction(async (tx) => {
    let updatedEvent: Event | null = null;

    if (resolution.kind === "shift_event" && resolution.patch) {
      const { eventId, startAt, endAt } = resolution.patch;
      const [ev] = await tx
        .update(events)
        .set({
          startAt: new Date(startAt),
          endAt: new Date(endAt),
          updatedAt: now,
        })
        .where(and(eq(events.id, eventId), eq(events.userId, userId)))
        .returning();
      updatedEvent = ev ?? null;
    }

    const [resolved] = await tx
      .update(conflicts)
      .set({ state: "resolved", updatedAt: now })
      .where(eq(conflicts.id, conflict.id))
      .returning();

    return { conflict: resolved ?? { ...conflict, state: "resolved" }, updatedEvent };
  });

  // Re-evaluate the user's schedule after applying the change.
  await runOrchestratorForUser(userId, { db: database, now });

  return result;
}

export async function dismissConflict(
  userId: string,
  conflictId: string,
  database: Database = defaultDb,
): Promise<Conflict> {
  const [conflict] = await database
    .select()
    .from(conflicts)
    .where(and(eq(conflicts.id, conflictId), eq(conflicts.userId, userId)))
    .limit(1);

  if (!conflict) throw new ConflictNotFoundError();
  if (conflict.state !== "open") throw new ConflictAlreadyClosedError(conflict.state);

  const [dismissed] = await database
    .update(conflicts)
    .set({ state: "dismissed", updatedAt: new Date() })
    .where(eq(conflicts.id, conflict.id))
    .returning();

  return dismissed ?? { ...conflict, state: "dismissed" };
}
