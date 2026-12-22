import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { createEvent, listEvents } from "@/ingestion/events-service";
import { CreateEventSchema, ListEventsQuerySchema } from "@/ingestion/validation";

export const dynamic = "force-dynamic";

/** GET /api/events — list the authenticated user's events with optional filters. */
export const GET = withAuth(async (req, { userId }) => {
  const url = new URL(req.url);
  const rawQuery: Record<string, string> = {};
  for (const key of ["from", "to", "sourceId", "status", "eventType", "limit"]) {
    const val = url.searchParams.get(key);
    if (val !== null && val !== "") rawQuery[key] = val;
  }

  const parsed = ListEventsQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const items = await listEvents(userId, parsed.data);
  return NextResponse.json({ events: items });
});

/** POST /api/events — create a manual event or task. */
export const POST = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = CreateEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const event = await createEvent(userId, parsed.data);
  return NextResponse.json({ event }, { status: 201 });
});
