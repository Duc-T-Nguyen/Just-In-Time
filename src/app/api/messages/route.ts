import { NextResponse } from "next/server";
import { withAuth } from "@/auth/guard";
import { listMessages, sendMessage } from "@/social/messages-service";
import { SocialForbiddenError } from "@/social/peers-service";
import { ListMessagesQuerySchema, SendMessageSchema } from "@/social/validation";

export const dynamic = "force-dynamic";

/** GET /api/messages?peerId=... | ?groupId=... — list persisted 1:1 or group messages. */
export const GET = withAuth(async (req, { userId }) => {
  const url = new URL(req.url);
  const parsed = ListMessagesQuerySchema.safeParse({
    peerId: url.searchParams.get("peerId") ?? undefined,
    groupId: url.searchParams.get("groupId") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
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
    const items = await listMessages(userId, parsed.data);
    return NextResponse.json({ messages: items });
  } catch (err) {
    if (err instanceof SocialForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});

/** POST /api/messages — persist and deliver a 1:1 or group message in real time. */
export const POST = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = SendMessageSchema.safeParse(body);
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
    const message = await sendMessage(userId, parsed.data);
    return NextResponse.json({ message }, { status: 201 });
  } catch (err) {
    if (err instanceof SocialForbiddenError) {
      return NextResponse.json({ error: "forbidden", message: err.message }, { status: 403 });
    }
    throw err;
  }
});
