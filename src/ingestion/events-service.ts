import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { calendarSources, events, type Event } from "@/db/schema";
import { runOrchestratorForUser } from "@/orchestrator/engine";
import type { CreateEventInput, ListEventsQuery, UpdateEventInput } from "./validation";

export type EventWithSource = Event & { sourceName: string | null };

export class EventRangeError extends Error {
  constructor() {
    super("endAt must be on or after startAt");
  }
}

export async function listEvents(
  userId: string,
  query: Partial<ListEventsQuery> = {},
  database: Database = defaultDb,
): Promise<EventWithSource[]> {
  const conditions: SQL[] = [eq(events.userId, userId)];

  if (query.from) conditions.push(gte(events.endAt, query.from));
  if (query.to) conditions.push(lte(events.startAt, query.to));
  if (query.sourceId) conditions.push(eq(events.sourceId, query.sourceId));
  if (query.status) conditions.push(eq(events.status, query.status));
  if (query.eventType) conditions.push(eq(events.eventType, query.eventType));

  const rows = await database
    .select({
      event: events,
      sourceName: calendarSources.name,
    })
    .from(events)
    .leftJoin(calendarSources, eq(events.sourceId, calendarSources.id))
    .where(and(...conditions))
    .orderBy(asc(events.startAt))
    .limit(query.limit ?? 200);

  return rows.map((r) => ({ ...r.event, sourceName: r.sourceName }));
}

export async function getEvent(
  userId: string,
  eventId: string,
  database: Database = defaultDb,
): Promise<Event | null> {
  const [row] = await database
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function createEvent(
  userId: string,
  input: CreateEventInput,
  database: Database = defaultDb,
): Promise<Event> {
  const [created] = await database
    .insert(events)
    .values({
      userId,
      sourceId: null,
      externalUid: null,
      title: input.title,
      description: input.description ?? null,
      startAt: input.startAt,
      endAt: input.endAt,
      isAllDay: input.isAllDay ?? false,
      sourceUrl: input.sourceUrl ?? null,
      eventType: input.eventType ?? "personal",
      priorityScore: input.priorityScore ?? 0,
      priorityOverride: input.priorityOverride ?? null,
      status: input.status ?? "scheduled",
    })
    .returning();
  if (!created) throw new Error("Failed to create event");
  await runOrchestratorForUser(userId, { db: database });
  return created;
}

export async function updateEvent(
  userId: string,
  eventId: string,
  input: UpdateEventInput,
  database: Database = defaultDb,
): Promise<Event | null> {
  const existing = await getEvent(userId, eventId, database);
  if (!existing) return null;

  const nextStart = input.startAt ?? existing.startAt;
  const nextEnd = input.endAt ?? existing.endAt;
  if (nextEnd < nextStart) throw new EventRangeError();

  const [updated] = await database
    .update(events)
    .set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
      ...(input.endAt !== undefined ? { endAt: input.endAt } : {}),
      ...(input.isAllDay !== undefined ? { isAllDay: input.isAllDay } : {}),
      ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}),
      ...(input.eventType !== undefined ? { eventType: input.eventType } : {}),
      ...(input.priorityScore !== undefined ? { priorityScore: input.priorityScore } : {}),
      ...(input.priorityOverride !== undefined ? { priorityOverride: input.priorityOverride } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(events.id, eventId), eq(events.userId, userId)))
    .returning();

  if (updated) {
    await runOrchestratorForUser(userId, { db: database });
  }
  return updated ?? null;
}

export async function deleteEvent(
  userId: string,
  eventId: string,
  database: Database = defaultDb,
): Promise<boolean> {
  const deleted = await database
    .delete(events)
    .where(and(eq(events.id, eventId), eq(events.userId, userId)))
    .returning({ id: events.id });
  if (deleted.length > 0) {
    await runOrchestratorForUser(userId, { db: database });
  }
  return deleted.length > 0;
}
