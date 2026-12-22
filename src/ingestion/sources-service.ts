import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { activityStream, calendarSources, events, users, type CalendarSource } from "@/db/schema";
import { parseIcs } from "./ics-parser";
import type { CreateSourceInput } from "./validation";
import { runOrchestratorForUser } from "@/orchestrator/engine";

export type CalendarSourceWithCount = CalendarSource & { eventCount: number };

export class SourceNotFoundError extends Error {
  constructor() {
    super("Calendar source not found");
  }
}

export class SourceConflictError extends Error {
  constructor() {
    super("A calendar source with this feed URL already exists");
  }
}

export class SourceNotSyncableError extends Error {
  constructor() {
    super("Manual sources cannot be synced from a remote feed");
  }
}

export async function listSources(
  userId: string,
  database: Database = defaultDb,
): Promise<CalendarSourceWithCount[]> {
  const rows = await database
    .select({
      source: calendarSources,
      eventCount: sql<number>`count(${events.id})::int`,
    })
    .from(calendarSources)
    .leftJoin(events, eq(events.sourceId, calendarSources.id))
    .where(eq(calendarSources.userId, userId))
    .groupBy(calendarSources.id)
    .orderBy(desc(calendarSources.createdAt));

  return rows.map((r) => ({ ...r.source, eventCount: r.eventCount }));
}

export async function createSource(
  userId: string,
  input: Omit<CreateSourceInput, "syncNow">,
  database: Database = defaultDb,
): Promise<CalendarSource> {
  try {
    const [created] = await database
      .insert(calendarSources)
      .values({
        userId,
        type: input.type,
        name: input.name ?? (input.type === "lms_ics" ? "UTD eLearning" : "iCal Feed"),
        feedUrl: input.feedUrl,
        syncStatus: "pending",
      })
      .returning();
    if (!created) throw new Error("Failed to create calendar source");
    return created;
  } catch (err) {
    if (typeof err === "object" && err && "code" in err && err.code === "23505") {
      throw new SourceConflictError();
    }
    throw err;
  }
}

export async function deleteSource(
  userId: string,
  sourceId: string,
  database: Database = defaultDb,
): Promise<boolean> {
  const deleted = await database
    .delete(calendarSources)
    .where(and(eq(calendarSources.id, sourceId), eq(calendarSources.userId, userId)))
    .returning({ id: calendarSources.id });
  return deleted.length > 0;
}

export type SyncResult =
  | {
      ok: true;
      unchanged: boolean;
      upsertedCount: number;
      source: CalendarSource;
    }
  | {
      ok: false;
      error: string;
      source: CalendarSource;
    };

export type SyncDeps = {
  db?: Database;
  fetchFn?: typeof fetch;
  now?: Date;
  windowDays?: number;
};

const FETCH_TIMEOUT_MS = 15_000;

/**
 * Fetch, parse, and idempotently upsert a calendar source's events.
 *
 * Non-negotiable resilience guarantee: on any network, HTTP, or parse error,
 * previously synced events are NEVER deleted. Instead, `sync_status` is set
 * to `"error"` and `last_error` records the failure message.
 */
export async function syncSource(
  userId: string,
  sourceId: string,
  deps: SyncDeps = {},
): Promise<SyncResult> {
  const database = deps.db ?? defaultDb;
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? new Date();

  const [source] = await database
    .select()
    .from(calendarSources)
    .where(and(eq(calendarSources.id, sourceId), eq(calendarSources.userId, userId)))
    .limit(1);

  if (!source) throw new SourceNotFoundError();
  if (source.type === "manual" || !source.feedUrl) throw new SourceNotSyncableError();

  const [owner] = await database
    .select({ timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const userTimezone = owner?.timezone ?? "America/Chicago";

  await database
    .update(calendarSources)
    .set({ syncStatus: "syncing", updatedAt: now })
    .where(eq(calendarSources.id, source.id));

  const recordFailure = async (message: string): Promise<SyncResult> => {
    const truncated = message.slice(0, 500);
    const [updated] = await database
      .update(calendarSources)
      .set({
        syncStatus: "error",
        lastError: truncated,
        updatedAt: now,
      })
      .where(eq(calendarSources.id, source.id))
      .returning();

    await database.insert(activityStream).values({
      userId,
      category: "sync",
      payload: {
        sourceId: source.id,
        sourceName: source.name,
        status: "error",
        error: truncated,
      },
    });

    return { ok: false, error: truncated, source: updated ?? source };
  };

  let bodyText: string;
  let newEtagOrHash: string;

  try {
    const headers: Record<string, string> = {
      Accept: "text/calendar, text/plain;q=0.9, */*;q=0.8",
      "User-Agent": "JustInTime-CalendarSync/1.0",
    };
    if (source.etagOrHash && !source.etagOrHash.startsWith("sha256:")) {
      headers["If-None-Match"] = source.etagOrHash;
    }

    const res = await fetchFn(source.feedUrl, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.status === 304) {
      const [updated] = await database
        .update(calendarSources)
        .set({
          syncStatus: "ok",
          lastSyncedAt: now,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(calendarSources.id, source.id))
        .returning();

      await database.insert(activityStream).values({
        userId,
        category: "sync",
        payload: {
          sourceId: source.id,
          sourceName: source.name,
          status: "ok",
          unchanged: true,
          eventsUpserted: 0,
        },
      });

      return { ok: true, unchanged: true, upsertedCount: 0, source: updated ?? source };
    }

    if (!res.ok) {
      return await recordFailure(`HTTP ${res.status} ${res.statusText || "Error"} from feed`);
    }

    bodyText = await res.text();
    const etag = res.headers.get("etag");
    const contentHash = `sha256:${createHash("sha256").update(bodyText).digest("hex")}`;
    newEtagOrHash = etag ?? contentHash;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error while fetching feed";
    return await recordFailure(msg);
  }

  let parsed;
  try {
    parsed = parseIcs(bodyText, {
      defaultTimezone: userTimezone,
      windowStart: now,
      windowDays: deps.windowDays ?? 90,
      sourceType: source.type,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to parse ICS feed";
    return await recordFailure(msg);
  }

  // Idempotent upsert keyed on (source_id, external_uid) inside a single transaction.
  const updatedSource = await database.transaction(async (tx) => {
    if (parsed.events.length > 0) {
      const values = parsed.events.map((ev) => ({
        userId,
        sourceId: source.id,
        externalUid: ev.externalUid,
        title: ev.title,
        description: ev.description,
        startAt: ev.startAt,
        endAt: ev.endAt,
        isAllDay: ev.isAllDay,
        sourceUrl: ev.sourceUrl,
        eventType: ev.eventType,
        status: ev.status,
      }));

      await tx
        .insert(events)
        .values(values)
        .onConflictDoUpdate({
          target: [events.sourceId, events.externalUid],
          set: {
            title: sql`excluded.title`,
            description: sql`excluded.description`,
            startAt: sql`excluded.start_at`,
            endAt: sql`excluded.end_at`,
            isAllDay: sql`excluded.is_all_day`,
            sourceUrl: sql`excluded.source_url`,
            eventType: sql`excluded.event_type`,
            status: sql`excluded.status`,
            updatedAt: now,
          },
        });
    }

    const [updated] = await tx
      .update(calendarSources)
      .set({
        name: source.name || parsed.calendarName || "iCal Feed",
        syncStatus: "ok",
        lastSyncedAt: now,
        etagOrHash: newEtagOrHash,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(calendarSources.id, source.id))
      .returning();

    await tx.insert(activityStream).values({
      userId,
      category: "sync",
      payload: {
        sourceId: source.id,
        sourceName: updated?.name ?? source.name,
        status: "ok",
        unchanged: false,
        eventsUpserted: parsed.events.length,
      },
    });

    return updated ?? source;
  });

  // Trigger orchestrator after successful feed sync (never auto-applies changes).
  await runOrchestratorForUser(userId, { db: database, now });

  return {
    ok: true,
    unchanged: false,
    upsertedCount: parsed.events.length,
    source: updatedSource,
  };
}
