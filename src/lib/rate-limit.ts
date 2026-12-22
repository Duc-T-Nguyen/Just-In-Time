/**
 * Lightweight sliding-window in-memory rate limiter for abuse-sensitive
 * endpoints (feed sync, peer search).
 *
 * Cached on globalThis so dev hot-reloads preserve state.
 */
import { NextResponse } from "next/server";

export type RateLimitConfig = {
  namespace: string;
  /** Maximum requests allowed within `windowMs`. */
  maxRequests: number;
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

const globalForRateLimit = globalThis as unknown as {
  __jitRateLimitBuckets?: Map<string, number[]>;
};

const buckets: Map<string, number[]> =
  globalForRateLimit.__jitRateLimitBuckets ??
  (globalForRateLimit.__jitRateLimitBuckets = new Map());

export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
  nowMs: number = Date.now(),
): RateLimitResult {
  const bucketKey = `${config.namespace}:${key}`;
  const windowStart = nowMs - config.windowMs;
  const existing = (buckets.get(bucketKey) ?? []).filter((ts) => ts > windowStart);

  if (existing.length >= config.maxRequests) {
    const oldest = existing[0] ?? nowMs;
    const retryAfterMs = Math.max(1000, oldest + config.windowMs - nowMs);
    buckets.set(bucketKey, existing);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  existing.push(nowMs);
  buckets.set(bucketKey, existing);
  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - existing.length),
    retryAfterSeconds: 0,
  };
}

export function rateLimitedResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    {
      error: "rate_limited",
      message: `Too many requests. Please retry in ${retryAfterSeconds}s.`,
      retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSeconds),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}

/** Clear all rate-limit buckets (for tests). */
export function resetRateLimits(): void {
  buckets.clear();
}
