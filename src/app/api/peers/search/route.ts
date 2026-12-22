import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { searchPeers } from "@/social/peers-service";
import { PeerSearchQuerySchema } from "@/social/validation";

export const dynamic = "force-dynamic";

const SEARCH_RATE_LIMIT = { namespace: "peers_search", maxRequests: 30, windowMs: 60_000 };

/** GET /api/peers/search?q= — find peers by display_name, handle, or course_code. */
export const GET = withAuth(async (req, { userId }) => {
  const limit = checkRateLimit(userId, SEARCH_RATE_LIMIT);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const url = new URL(req.url);
  const parsed = PeerSearchQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? "",
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const peers = await searchPeers(userId, parsed.data.q, parsed.data.limit);
  return NextResponse.json({ peers });
});
