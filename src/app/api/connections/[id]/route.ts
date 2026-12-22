import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import {
  ConnectionNotFoundError,
  InvalidConnectionActionError,
  updateConnection,
} from "@/social/connections-service";
import { SocialForbiddenError } from "@/social/peers-service";
import { UpdateConnectionSchema } from "@/social/validation";

export const dynamic = "force-dynamic";

/** PATCH /api/connections/:id — accept, decline, block, or toggle share_availability. */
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

  const parsed = UpdateConnectionSchema.safeParse(body);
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
    const connection = await updateConnection(userId, id, parsed.data);
    return NextResponse.json({ connection });
  } catch (err) {
    if (err instanceof ConnectionNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof SocialForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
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
