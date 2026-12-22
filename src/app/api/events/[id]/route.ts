import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { deleteEvent, EventRangeError, getEvent, updateEvent } from "@/ingestion/events-service";
import { UpdateEventSchema, UuidSchema } from "@/ingestion/validation";

export const dynamic = "force-dynamic";

/** GET /api/events/:id — fetch a single event owned by the current user. */
export const GET = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }
  const event = await getEvent(userId, id);
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ event });
});

/** PATCH /api/events/:id — update fields or mark an event complete/cancelled. */
export const PATCH = withAuth<Promise<{ id: string }>>(async (req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = UpdateEventSchema.safeParse(body);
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
    const event = await updateEvent(userId, id, parsed.data);
    if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ event });
  } catch (err) {
    if (err instanceof EventRangeError) {
      return NextResponse.json(
        { error: "validation_error", message: err.message },
        { status: 400 },
      );
    }
    throw err;
  }
});

/** DELETE /api/events/:id — delete an event owned by the current user. */
export const DELETE = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }
  const deleted = await deleteEvent(userId, id);
  if (!deleted) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ deleted: true, id });
});
