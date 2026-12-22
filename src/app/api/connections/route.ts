import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import {
  ConnectionConflictError,
  InvalidConnectionActionError,
  listConnections,
  requestConnection,
} from "@/social/connections-service";
import { PeerNotFoundError, SocialForbiddenError } from "@/social/peers-service";
import { RequestConnectionSchema } from "@/social/validation";

export const dynamic = "force-dynamic";

/** GET /api/connections — list the current user's connections and pending requests. */
export const GET = withAuth(async (_req, { userId }) => {
  const items = await listConnections(userId);
  return NextResponse.json({ connections: items });
});

/** POST /api/connections — send a connection request to another user. */
export const POST = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = RequestConnectionSchema.safeParse(body);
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
    const connection = await requestConnection(userId, parsed.data);
    return NextResponse.json({ connection }, { status: 201 });
  } catch (err) {
    if (err instanceof PeerNotFoundError) {
      return NextResponse.json({ error: "not_found", message: err.message }, { status: 404 });
    }
    if (err instanceof SocialForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    if (err instanceof ConnectionConflictError) {
      return NextResponse.json({ error: "conflict", message: err.message }, { status: 409 });
    }
    if (err instanceof InvalidConnectionActionError) {
      return NextResponse.json(
        { error: "validation_error", message: err.message },
        { status: 400 },
      );
    }
    throw err;
  }
});
