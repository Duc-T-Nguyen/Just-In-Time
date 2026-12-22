import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { createStudyGroup, listStudyGroups } from "@/scheduler/groups-service";
import { CreateGroupSchema } from "@/scheduler/validation";

export const dynamic = "force-dynamic";

/** GET /api/groups — list study groups the current user belongs to. */
export const GET = withAuth(async (_req, { userId }) => {
  const groups = await listStudyGroups(userId);
  return NextResponse.json({ groups });
});

/** POST /api/groups — create a study group and optionally invite members. */
export const POST = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = CreateGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const group = await createStudyGroup(userId, parsed.data);
  return NextResponse.json({ group }, { status: 201 });
});
