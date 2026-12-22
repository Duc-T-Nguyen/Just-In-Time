import { beforeEach, describe, expect, it } from "vitest";
import { checkRateLimit, rateLimitedResponse, resetRateLimits } from "./rate-limit";

describe("rate-limit", () => {
  beforeEach(() => resetRateLimits());

  it("allows up to maxRequests within the window, blocks excess, and resets after windowMs", () => {
    const cfg = { namespace: "test_sync", maxRequests: 2, windowMs: 10_000 };
    expect(checkRateLimit("u1", cfg, 1000)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(checkRateLimit("u1", cfg, 2000)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const blocked = checkRateLimit("u1", cfg, 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(8);

    // Independent user key is unaffected
    expect(checkRateLimit("u2", cfg, 3000).allowed).toBe(true);

    // After the window slides past the first request (1000 + 10_000 = 11_000)
    expect(checkRateLimit("u1", cfg, 11_500).allowed).toBe(true);
  });

  it("formats a 429 response with Retry-After header", async () => {
    const res = rateLimitedResponse(42);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(await res.json()).toMatchObject({ error: "rate_limited", retryAfterSeconds: 42 });
  });
});
