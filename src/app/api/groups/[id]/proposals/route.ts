import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import { GroupForbiddenError, GroupNotFoundError } from "@/scheduler/groups-service";
import { createStudyProposal, listGroupProposals } from "@/scheduler/proposals-service";
import { CreateProposalSchema } from "@/scheduler/validation";

export const dynamic = "force-dynamic";

/** GET /api/groups/:id/proposals — list proposals and votes for a study group. */
export const GET = withAuth<Promise<{ id: string }>>(async (_req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }
  try {
    const proposals = await listGroupProposals(userId, id);
    return NextResponse.json({ proposals });
  } catch (err) {
    if (err instanceof GroupForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});

/** POST /api/groups/:id/proposals — compute top 3 privacy-safe candidate windows & create proposal. */
export const POST = withAuth<Promise<{ id: string }>>(async (req, { userId, params }) => {
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  let body: unknown = {};
  const text = await req.text();
  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
  }

  const parsed = CreateProposalSchema.safeParse(body);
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
    const result = await createStudyProposal(userId, id, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof GroupNotFoundError) {
      return NextResponse.json({ error: "not_found", message: err.message }, { status: 404 });
    }
    if (err instanceof GroupForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});
