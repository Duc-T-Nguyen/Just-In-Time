import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import {
  ConflictAlreadyClosedError,
  ConflictNotFoundError,
  dismissConflict,
} from "@/orchestrator/conflicts-service";

export const dynamic = "force-dynamic";

/** POST /api/conflicts/:id/dismiss — dismiss an open conflict without modifying events. */
export const POST = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  try {
    const conflict = await dismissConflict(userId, id);
    return NextResponse.json({ conflict });
  } catch (err) {
    if (err instanceof ConflictNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof ConflictAlreadyClosedError) {
      return NextResponse.json({ error: "conflict", message: err.message }, { status: 409 });
    }
    throw err;
  }
});
