import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { UuidSchema } from "@/ingestion/validation";
import {
  addStudyGroupMember,
  GroupForbiddenError,
  GroupNotFoundError,
  TargetUserNotFoundError,
} from "@/scheduler/groups-service";
import { AddGroupMemberSchema } from "@/scheduler/validation";

export const dynamic = "force-dynamic";

/** POST /api/groups/:id/members — invite a member (by userId/handle) or self-join (empty body). */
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

  const parsed = AddGroupMemberSchema.safeParse(body);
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
    const result = await addStudyGroupMember(userId, id, parsed.data);
    return NextResponse.json(result, { status: result.joined ? 201 : 200 });
  } catch (err) {
    if (err instanceof GroupNotFoundError || err instanceof TargetUserNotFoundError) {
      return NextResponse.json({ error: "not_found", message: err.message }, { status: 404 });
    }
    if (err instanceof GroupForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});
