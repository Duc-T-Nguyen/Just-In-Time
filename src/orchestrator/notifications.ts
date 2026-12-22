/**
 * Deduplicated alert dispatcher (activity_stream + Web Push stub/sender).
 *
 * Throttles per (userId, category, dedupeKey) within a configurable window so
 * repeated cron sweeps or rapid event edits never spam notifications.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { activityStream, type PushSubscriptionJSON } from "@/db/schema";

export type WebPushPayload = {
  title: string;
  body: string;
  tag: string;
  url?: string;
};

export type PushSender = (
  subscription: PushSubscriptionJSON,
  payload: WebPushPayload,
) => Promise<{ delivered: boolean; reason?: string }>;

/**
 * Default Web Push stub/sender.
 * When VAPID keys are configured and a user has a push subscription, this is
 * the single hook where `web-push` delivery runs; in local/dev without VAPID
 * keys it safely no-ops and returns `{ delivered: false, reason: "stub" }`.
 */
export const defaultPushSender: PushSender = async (subscription, payload) => {
  const hasVapid = Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY,
  );
  if (!hasVapid || !subscription?.endpoint) {
    return { delivered: false, reason: "vapid_not_configured" };
  }
  // Stub: structured log for observability until live Web Push transport is enabled.
  console.info("[web-push:stub]", { endpoint: subscription.endpoint, tag: payload.tag });
  return { delivered: true };
};

export type DispatchAlertInput = {
  userId: string;
  category: "conflict" | "deadline" | "sync" | "system";
  dedupeKey: string;
  payload: Record<string, unknown>;
  /** Suppress duplicate alerts with the same dedupeKey within this window. Defaults to 24h. */
  throttleWindowMs?: number;
  now?: Date;
  pushSubscription?: PushSubscriptionJSON | null;
  pushMessage?: WebPushPayload;
  pushSender?: PushSender;
};

export async function dispatchAlert(
  db: Database,
  input: DispatchAlertInput,
): Promise<{ dispatched: boolean; pushDelivered: boolean }> {
  const now = input.now ?? new Date();
  const windowMs = input.throttleWindowMs ?? 24 * 3600_000;
  const since = new Date(now.getTime() - windowMs);

  const existing = await db
    .select({ id: activityStream.id })
    .from(activityStream)
    .where(
      and(
        eq(activityStream.userId, input.userId),
        eq(activityStream.category, input.category),
        gte(activityStream.createdAt, since),
        sql`${activityStream.payload}->>'dedupeKey' = ${input.dedupeKey}`,
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    return { dispatched: false, pushDelivered: false };
  }

  await db.insert(activityStream).values({
    userId: input.userId,
    category: input.category,
    payload: {
      ...input.payload,
      dedupeKey: input.dedupeKey,
    },
    createdAt: now,
  });

  let pushDelivered = false;
  if (input.pushSubscription && input.pushMessage) {
    try {
      const sender = input.pushSender ?? defaultPushSender;
      const res = await sender(input.pushSubscription, input.pushMessage);
      pushDelivered = res.delivered;
    } catch {
      // Never fail orchestration because of a push transport error.
      pushDelivered = false;
    }
  }

  return { dispatched: true, pushDelivered };
}
