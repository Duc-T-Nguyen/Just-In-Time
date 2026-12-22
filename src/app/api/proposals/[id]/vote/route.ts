import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import { GroupForbiddenError } from "@/scheduler/groups-service";
import {
  InvalidWindowIndexError,
  ProposalClosedError,
  ProposalNotFoundError,
  voteStudyProposal,
} from "@/scheduler/proposals-service";
import { VoteProposalSchema } from "@/scheduler/validation";

export const dynamic = "force-dynamic";

/** POST /api/proposals/:id/vote — record a member's approve or veto vote. */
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

  const parsed = VoteProposalSchema.safeParse(body);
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
    const proposal = await voteStudyProposal(userId, id, parsed.data);
    return NextResponse.json({ proposal });
  } catch (err) {
    if (err instanceof ProposalNotFoundError) {
      return NextResponse.json({ error: "not_found", message: err.message }, { status: 404 });
    }
    if (err instanceof GroupForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    if (err instanceof ProposalClosedError) {
      return NextResponse.json({ error: "conflict", message: err.message }, { status: 409 });
    }
    if (err instanceof InvalidWindowIndexError) {
      return NextResponse.json(
        { error: "validation_error", message: err.message },
        { status: 400 },
      );
    }
    throw err;
  }
});
