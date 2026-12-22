import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { deleteSource } from "@/ingestion/sources-service";
import { UuidSchema } from "@/ingestion/validation";

export const dynamic = "force-dynamic";

/** DELETE /api/sources/:id — remove a calendar feed subscription. */
export const DELETE = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }
  const deleted = await deleteSource(userId, id);
  if (!deleted) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id });
});
