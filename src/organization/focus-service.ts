/**
 * Dashboard Focus view: Due Next, Open Conflicts, Today's Focus.
 */
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { calendarSources, events, users, type Event } from "@/db/schema";
import { addDays, localDateOf, zonedTimeToUtc } from "@/lib/time";
import { listConflicts, type ConflictWithEvents } from "@/orchestrator/conflicts-service";
import { buildEventOrigin, type EventOrigin } from "./origin";
import { computePriorityScore } from "./priority";

export type FocusEventItem = {
  id: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  isAllDay: boolean;
  eventType: Event["eventType"];
  status: Event["status"];
  priorityScore: number;
  priorityOverride: number | null;
  sourceUrl: string | null;
  origin: EventOrigin;
};

export type DashboardFocus = {
  timezone: string;
  generatedAt: string;
  /** Scheduled upcoming obligations & tasks ranked by priorityScore DESC, startAt ASC. */
  dueNext: FocusEventItem[];
  /** Currently open conflicts (dismissed/resolved are excluded). */
  openConflicts: ConflictWithEvents[];
  /** Scheduled events overlapping "today" in the user's local timezone, chronological. */
  todaysFocus: FocusEventItem[];
};

export type FocusOptions = {
  db?: Database;
  now?: Date;
  dueNextLimit?: number;
  lookaheadDays?: number;
};

export async function getDashboardFocus(
  userId: string,
  options: FocusOptions = {},
): Promise<DashboardFocus> {
  const database = options.db ?? defaultDb;
  const now = options.now ?? new Date();
  const dueNextLimit = options.dueNextLimit ?? 15;
  const lookaheadDays = options.lookaheadDays ?? 30;

  const [user] = await database
    .select({ timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const timezone = user?.timezone ?? "America/Chicago";

  // Local "today" bounds in the user's IANA timezone, converted to UTC.
  const todayLocal = localDateOf(now, timezone);
  const todayStartUtc = zonedTimeToUtc(todayLocal, 0, 0, timezone);
  const tomorrowStartUtc = zonedTimeToUtc(addDays(todayLocal, 1), 0, 0, timezone);

  const horizonEnd = new Date(now.getTime() + lookaheadDays * 24 * 3600_000);
  const queryStart = todayStartUtc < now ? todayStartUtc : now;

  const [eventRows, openConflicts] = await Promise.all([
    database
      .select({
        event: events,
        sourceName: calendarSources.name,
        sourceType: calendarSources.type,
        sourceFeedUrl: calendarSources.feedUrl,
      })
      .from(events)
      .leftJoin(calendarSources, eq(events.sourceId, calendarSources.id))
      .where(
        and(
          eq(events.userId, userId),
          eq(events.status, "scheduled"),
          gte(events.endAt, queryStart),
          lte(events.startAt, horizonEnd),
        ),
      )
      .orderBy(asc(events.startAt)),
    listConflicts(userId, "open", database),
  ]);

  const enriched: FocusEventItem[] = eventRows.map((row) => {
    const ev = row.event;
    const score = computePriorityScore(
      {
        eventType: ev.eventType,
        startAt: ev.startAt,
        status: ev.status,
        priorityOverride: ev.priorityOverride,
      },
      now,
    );
    const origin = buildEventOrigin(
      ev,
      row.sourceType
        ? { name: row.sourceName, type: row.sourceType, feedUrl: row.sourceFeedUrl }
        : null,
    );
    return {
      id: ev.id,
      title: ev.title,
      description: ev.description,
      startAt: ev.startAt,
      endAt: ev.endAt,
      isAllDay: ev.isAllDay,
      eventType: ev.eventType,
      status: ev.status,
      priorityScore: score,
      priorityOverride: ev.priorityOverride,
      sourceUrl: origin.verifiedUrl,
      origin,
    };
  });

  // Due Next: upcoming scheduled non-all-day items (endAt >= now), ranked by priority DESC, startAt ASC.
  const dueNext = enriched
    .filter((item) => !item.isAllDay && item.endAt >= now)
    .sort((a, b) => b.priorityScore - a.priorityScore || a.startAt.getTime() - b.startAt.getTime())
    .slice(0, dueNextLimit);

  // Today's Focus: scheduled items overlapping [todayStartUtc, tomorrowStartUtc), chronological.
  const todaysFocus = enriched
    .filter((item) => item.startAt < tomorrowStartUtc && item.endAt >= todayStartUtc)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());

  return {
    timezone,
    generatedAt: now.toISOString(),
    dueNext,
    openConflicts,
    todaysFocus,
  };
}
