import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import {
  SourceNotFoundError,
  SourceNotSyncableError,
  syncSource,
} from "@/ingestion/sources-service";

export const dynamic = "force-dynamic";

const SYNC_RATE_LIMIT = { namespace: "sources_sync", maxRequests: 10, windowMs: 60_000 };

/** POST /api/sources/:id/sync — fetch and idempotently upsert events for a feed. */
export const POST = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const limit = checkRateLimit(userId, SYNC_RATE_LIMIT);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  try {
    const result = await syncSource(userId, id);
    if (!result.ok) {
      return NextResponse.json(result, { status: 502 });
    }
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof SourceNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof SourceNotSyncableError) {
      return NextResponse.json({ error: "bad_request", message: err.message }, { status: 400 });
    }
    throw err;
  }
});
