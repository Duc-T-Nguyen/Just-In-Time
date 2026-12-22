import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { db } from "@/db/client";
import { activityStream } from "@/db/schema";

export const dynamic = "force-dynamic";

/** GET /api/activity — list the authenticated user's recent activity stream items. */
export const GET = withAuth(async (_req, { userId }) => {
  const items = await db
    .select()
    .from(activityStream)
    .where(eq(activityStream.userId, userId))
    .orderBy(desc(activityStream.createdAt))
    .limit(50);
  return NextResponse.json({ items });
});
