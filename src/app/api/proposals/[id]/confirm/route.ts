import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import { GroupForbiddenError } from "@/scheduler/groups-service";
import {
  confirmStudyProposal,
  InvalidWindowIndexError,
  ProposalClosedError,
  ProposalNotFoundError,
  ProposalVetoedError,
} from "@/scheduler/proposals-service";
import { ConfirmProposalSchema } from "@/scheduler/validation";

export const dynamic = "force-dynamic";

/** POST /api/proposals/:id/confirm — confirm a window and write study_session to consenting users. */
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

  const parsed = ConfirmProposalSchema.safeParse(body);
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
    const result = await confirmStudyProposal(userId, id, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ProposalNotFoundError) {
      return NextResponse.json({ error: "not_found", message: err.message }, { status: 404 });
    }
    if (err instanceof GroupForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    if (err instanceof ProposalClosedError || err instanceof ProposalVetoedError) {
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
