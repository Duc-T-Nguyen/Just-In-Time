/**
 * Deterministic priority scoring for upcoming academic obligations and tasks.
 *
 * Combines:
 *  1. `event_type` base weight (`exam > assignment > class > study_session > personal`)
 *  2. Time remaining until `start_at` / due date
 *  3. Optional explicit user `priority_override` (0–100)
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { events, type Event } from "@/db/schema";

export const EVENT_TYPE_WEIGHTS: Record<Event["eventType"], number> = {
  exam: 55,
  assignment: 45,
  class: 22,
  study_session: 15,
  personal: 8,
};

export type PriorityScoreInput = {
  eventType: Event["eventType"];
  startAt: Date;
  status: Event["status"];
  priorityOverride?: number | null;
};

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Time-remaining urgency boost (0–45) based on hours until `startAt`. */
function timeUrgencyBoost(hoursUntil: number): number {
  if (hoursUntil <= 6) return 45;
  if (hoursUntil <= 24) return 38;
  if (hoursUntil <= 48) return 30;
  if (hoursUntil <= 72) return 24;
  if (hoursUntil <= 168) return 16; // 7 days
  if (hoursUntil <= 336) return 9; // 14 days
  if (hoursUntil <= 720) return 4; // 30 days
  return 0;
}

/**
 * Compute a deterministic priority score in [0, 100].
 * Completed or cancelled events always score 0.
 */
export function computePriorityScore(input: PriorityScoreInput, now: Date = new Date()): number {
  if (input.status !== "scheduled") return 0;

  if (input.priorityOverride !== undefined && input.priorityOverride !== null) {
    return clampScore(input.priorityOverride);
  }

  const base = EVENT_TYPE_WEIGHTS[input.eventType] ?? EVENT_TYPE_WEIGHTS.personal;
  const hoursUntil = (input.startAt.getTime() - now.getTime()) / 3600_000;
  return clampScore(base + timeUrgencyBoost(hoursUntil));
}

/**
 * Recalculate and persist `priority_score` for all events belonging to `userId`
 * whose stored score differs from the deterministic score.
 */
export async function recalculateUserPriorities(
  userId: string,
  opts: { db?: Database; now?: Date } = {},
): Promise<{ updatedCount: number }> {
  const database = opts.db ?? defaultDb;
  const now = opts.now ?? new Date();

  const rows = await database
    .select({
      id: events.id,
      eventType: events.eventType,
      startAt: events.startAt,
      status: events.status,
      priorityScore: events.priorityScore,
      priorityOverride: events.priorityOverride,
    })
    .from(events)
    .where(eq(events.userId, userId));

  let updatedCount = 0;
  for (const row of rows) {
    const nextScore = computePriorityScore(
      {
        eventType: row.eventType,
        startAt: row.startAt,
        status: row.status,
        priorityOverride: row.priorityOverride,
      },
      now,
    );
    if (nextScore !== row.priorityScore) {
      await database.update(events).set({ priorityScore: nextScore }).where(eq(events.id, row.id));
      updatedCount++;
    }
  }

  return { updatedCount };
}
