import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import {
  applyConflictResolution,
  ConflictAlreadyClosedError,
  ConflictNotFoundError,
  ResolutionNotFoundError,
} from "@/orchestrator/conflicts-service";

export const dynamic = "force-dynamic";

const ApplySchema = z.object({
  resolutionId: z.string().min(1, "resolutionId is required"),
});

/** POST /api/conflicts/:id/apply — apply a chosen proposed resolution and resolve the conflict. */
export const POST = withAuth<Promise<{ id: string }>>(async (req, { userId, params }) => {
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

  const parsed = ApplySchema.safeParse(body);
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
    const result = await applyConflictResolution(userId, id, parsed.data.resolutionId);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ConflictNotFoundError) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof ConflictAlreadyClosedError) {
      return NextResponse.json({ error: "conflict", message: err.message }, { status: 409 });
    }
    if (err instanceof ResolutionNotFoundError) {
      return NextResponse.json(
        { error: "validation_error", message: err.message },
        { status: 400 },
      );
    }
    throw err;
  }
});
