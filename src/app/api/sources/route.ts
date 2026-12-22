import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import {
  createSource,
  listSources,
  SourceConflictError,
  syncSource,
} from "@/ingestion/sources-service";
import { CreateSourceSchema } from "@/ingestion/validation";

export const dynamic = "force-dynamic";

/** GET /api/sources — list the authenticated user's calendar feed subscriptions. */
export const GET = withAuth(async (_req, { userId }) => {
  const sources = await listSources(userId);
  return NextResponse.json({ sources });
});

/** POST /api/sources — subscribe to an external .ics/iCal feed (optionally sync immediately). */
export const POST = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = CreateSourceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const { syncNow, ...sourceInput } = parsed.data;
  try {
    const source = await createSource(userId, sourceInput);
    if (syncNow) {
      const sync = await syncSource(userId, source.id);
      return NextResponse.json({ source: sync.source, sync }, { status: 201 });
    }
    return NextResponse.json({ source }, { status: 201 });
  } catch (err) {
    if (err instanceof SourceConflictError) {
      return NextResponse.json({ error: "conflict", message: err.message }, { status: 409 });
    }
    throw err;
  }
});
