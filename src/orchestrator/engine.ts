/**
 * Central Orchestration Engine.
 *
 * Triggered by:
 *  - Feed sync completion (`syncSource`)
 *  - Manual event create/update/delete (`events-service`)
 *  - Periodic 15-minute sweep (`runOrchestratorSweep` / `POST /api/orchestrator/sweep`)
 *
 * User Autonomy Gate: NEVER modifies or deletes any row in `events`.
 */
import { and, eq, gte, lte } from "drizzle-orm";
import { db as defaultDb, type Database } from "@/db/client";
import { conflicts, events, users } from "@/db/schema";
import { detectConflicts, type DetectedConflict, type DetectorOptions } from "./detector";
import { dispatchAlert, type PushSender } from "./notifications";
import { recalculateUserPriorities } from "@/organization/priority";

export type OrchestratorOptions = DetectorOptions & {
  db?: Database;
  pushSender?: PushSender;
  /** Lookahead window in days for scanning upcoming events (defaults to 30). */
  lookaheadDays?: number;
  /** Approaching deadline alert horizon in hours (defaults to 48). */
  deadlineAlertHours?: number;
};

export type UserOrchestrationResult = {
  userId: string;
  conflictsCreated: number;
  conflictsResolvedAutomatically: number;
  alertsDispatched: number;
  deadlineAlertsDispatched: number;
};

function conflictKey(type: string, eventAId: string, eventBId: string | null): string {
  // Normalize pair order for symmetric pair rules so (A, B) and (B, A) collide cleanly.
  if (eventBId && type !== "workload_cluster") {
    const [first, second] = eventAId < eventBId ? [eventAId, eventBId] : [eventBId, eventAId];
    return `${type}:${first}:${second}`;
  }
  return `${type}:${eventAId}:${eventBId ?? ""}`;
}

export async function runOrchestratorForUser(
  userId: string,
  options: OrchestratorOptions = {},
): Promise<UserOrchestrationResult> {
  const database = options.db ?? defaultDb;
  const now = options.now ?? new Date();
  const lookaheadDays = options.lookaheadDays ?? 90;
  const deadlineAlertHours = options.deadlineAlertHours ?? 48;

  const windowStart = new Date(now.getTime() - 3600_000);
  const windowEnd = new Date(now.getTime() + lookaheadDays * 24 * 3600_000);

  const [userRow] = await database
    .select({
      id: users.id,
      pushSubscription: users.pushSubscription,
      privacySettings: users.privacySettings,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!userRow) {
    return {
      userId,
      conflictsCreated: 0,
      conflictsResolvedAutomatically: 0,
      alertsDispatched: 0,
      deadlineAlertsDispatched: 0,
    };
  }

  // Phase 4 hook: recalculate deterministic priority_score (respecting priority_override)
  // before conflict detection so workload_cluster sees up-to-date scores.
  await recalculateUserPriorities(userId, { db: database, now });

  const userEvents = await database
    .select()
    .from(events)
    .where(
      and(
        eq(events.userId, userId),
        eq(events.status, "scheduled"),
        gte(events.endAt, windowStart),
        lte(events.startAt, windowEnd),
      ),
    );

  const existingConflicts = await database
    .select()
    .from(conflicts)
    .where(eq(conflicts.userId, userId));

  const effectiveBufferMinutes =
    options.bufferMinutes ?? userRow.privacySettings?.bufferMinutes ?? 15;
  const effectivePushSub =
    userRow.privacySettings?.notificationsEnabled === false ? null : userRow.pushSubscription;

  const detected = detectConflicts(userEvents, {
    now,
    bufferMinutes: effectiveBufferMinutes,
    clusterWindowHours: options.clusterWindowHours,
    clusterThreshold: options.clusterThreshold,
  });

  const existingByKey = new Map<string, (typeof existingConflicts)[number]>();
  for (const row of existingConflicts) {
    existingByKey.set(conflictKey(row.type, row.eventAId, row.eventBId), row);
  }

  const detectedKeys = new Set<string>();
  let conflictsCreated = 0;
  let alertsDispatched = 0;

  for (const item of detected) {
    const key = conflictKey(item.type, item.eventAId, item.eventBId);
    detectedKeys.add(key);

    const prev = existingByKey.get(key);
    if (prev) {
      // Respect user decisions on dismissed/resolved conflicts — never recreate.
      if (prev.state === "open") {
        // Refresh resolutions/severity in place without creating duplicates or re-alerting.
        const resolutionsChanged =
          JSON.stringify(prev.proposedResolutions) !== JSON.stringify(item.proposedResolutions);
        if (prev.severity !== item.severity || resolutionsChanged) {
          await database
            .update(conflicts)
            .set({
              severity: item.severity,
              proposedResolutions: item.proposedResolutions,
              updatedAt: now,
            })
            .where(eq(conflicts.id, prev.id));
        }
      }
      continue;
    }

    const [created] = await database
      .insert(conflicts)
      .values({
        userId,
        eventAId: item.eventAId,
        eventBId: item.eventBId,
        type: item.type,
        severity: item.severity,
        proposedResolutions: item.proposedResolutions,
        state: "open",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (created) {
      conflictsCreated++;
      const alert = await dispatchAlert(database, {
        userId,
        category: "conflict",
        dedupeKey: `conflict:${key}`,
        payload: {
          conflictId: created.id,
          type: item.type,
          severity: item.severity,
          title: item.summary,
          startAt: item.startsAt,
          resolutionCount: item.proposedResolutions.length,
        },
        now,
        pushSubscription: effectivePushSub,
        pushMessage: {
          title: `Schedule conflict (${item.severity})`,
          body: item.summary,
          tag: `conflict:${created.id}`,
          url: "/dashboard",
        },
        pushSender: options.pushSender,
      });
      if (alert.dispatched) alertsDispatched++;
    }
  }

  // Close stale open conflicts whose underlying overlap/buffer issue no longer exists.
  let conflictsResolvedAutomatically = 0;
  for (const row of existingConflicts) {
    if (row.state !== "open") continue;
    const key = conflictKey(row.type, row.eventAId, row.eventBId);
    if (!detectedKeys.has(key)) {
      await database
        .update(conflicts)
        .set({ state: "resolved", updatedAt: now })
        .where(eq(conflicts.id, row.id));
      conflictsResolvedAutomatically++;
    }
  }

  // Dispatch deduplicated approaching-deadline alerts (exams & assignments within 48h).
  let deadlineAlertsDispatched = 0;
  const deadlineHorizon = new Date(now.getTime() + deadlineAlertHours * 3600_000);
  for (const ev of userEvents) {
    if (ev.eventType !== "exam" && ev.eventType !== "assignment") continue;
    if (ev.startAt < now || ev.startAt > deadlineHorizon) continue;

    const hoursLeft = Math.max(0, Math.round((ev.startAt.getTime() - now.getTime()) / 3600_000));
    const bucket = hoursLeft <= 24 ? "24h" : "48h";
    const alert = await dispatchAlert(database, {
      userId,
      category: "deadline",
      dedupeKey: `deadline:${ev.id}:${bucket}`,
      throttleWindowMs: 48 * 3600_000,
      payload: {
        eventId: ev.id,
        eventType: ev.eventType,
        title: ev.title,
        dueAt: ev.startAt.toISOString(),
        hoursRemaining: hoursLeft,
        sourceUrl: ev.sourceUrl,
      },
      now,
      pushSubscription: effectivePushSub,
      pushMessage: {
        title: `Upcoming ${ev.eventType} (${hoursLeft}h left)`,
        body: ev.title,
        tag: `deadline:${ev.id}:${bucket}`,
        url: ev.sourceUrl ?? "/dashboard",
      },
      pushSender: options.pushSender,
    });
    if (alert.dispatched) deadlineAlertsDispatched++;
  }

  return {
    userId,
    conflictsCreated,
    conflictsResolvedAutomatically,
    alertsDispatched,
    deadlineAlertsDispatched,
  };
}

export type SweepResult = {
  usersProcessed: number;
  conflictsCreated: number;
  alertsDispatched: number;
  deadlineAlertsDispatched: number;
  ranAt: string;
};

/**
 * Periodic sweep across all users (intended for a 15-minute cron schedule).
 * Idempotent: duplicate runs create zero duplicate conflicts and zero spam alerts.
 */
export async function runOrchestratorSweep(
  options: OrchestratorOptions = {},
): Promise<SweepResult> {
  const database = options.db ?? defaultDb;
  const now = options.now ?? new Date();
  const allUsers = await database.select({ id: users.id }).from(users);

  let conflictsCreated = 0;
  let alertsDispatched = 0;
  let deadlineAlertsDispatched = 0;

  for (const u of allUsers) {
    const res = await runOrchestratorForUser(u.id, { ...options, db: database, now });
    conflictsCreated += res.conflictsCreated;
    alertsDispatched += res.alertsDispatched;
    deadlineAlertsDispatched += res.deadlineAlertsDispatched;
  }

  return {
    usersProcessed: allUsers.length,
    conflictsCreated,
    alertsDispatched,
    deadlineAlertsDispatched,
    ranAt: now.toISOString(),
  };
}

export type { DetectedConflict };
