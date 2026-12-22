import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import {
  getPeerAvailability,
  PeerNotFoundError,
  SocialForbiddenError,
} from "@/social/peers-service";
import { PeerAvailabilityQuerySchema } from "@/social/validation";

export const dynamic = "force-dynamic";

/**
 * GET /api/peers/:id/availability — returns ONLY anonymous busy intervals for
 * an accepted connection with share_availability = true. Returns 403 otherwise.
 */
export const GET = withAuth<Promise<{ id: string }>>(async (req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  const url = new URL(req.url);
  const parsed = PeerAvailabilityQuerySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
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

  try {
    const availability = await getPeerAvailability(userId, id, parsed.data);
    return NextResponse.json(availability);
  } catch (err) {
    if (err instanceof PeerNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof SocialForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});
