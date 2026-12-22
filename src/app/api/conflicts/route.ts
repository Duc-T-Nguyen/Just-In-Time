import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/guard";
import { listConflicts } from "@/orchestrator/conflicts-service";

export const dynamic = "force-dynamic";

const StateSchema = z.enum(["open", "resolved", "dismissed"]).optional();

/** GET /api/conflicts — list the authenticated user's conflicts (optionally filtered by state). */
export const GET = withAuth(async (req, { userId }) => {
  const stateParam = new URL(req.url).searchParams.get("state") ?? undefined;
  const parsed = StateSchema.safeParse(stateParam);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation_error", message: "Invalid state filter" },
      { status: 400 },
    );
  }
  const items = await listConflicts(userId, parsed.data);
  return NextResponse.json({ conflicts: items });
});
