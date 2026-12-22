import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { getDashboardFocus } from "@/organization/focus-service";

export const dynamic = "force-dynamic";

/** GET /api/dashboard/focus — returns Due Next, Open Conflicts, and Today's Focus. */
export const GET = withAuth(async (_req, { userId }) => {
  const focus = await getDashboardFocus(userId);
  return NextResponse.json(focus);
});
