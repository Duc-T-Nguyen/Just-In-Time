import { NextResponse } from "next/server";
import { auth } from "./index";

export type AuthContext = { userId: string };

export function unauthorized(message = "Authentication required") {
  return NextResponse.json({ error: "unauthorized", message }, { status: 401 });
}

/** Resolve the current session's user id, or null when unauthenticated. */
export async function getSessionUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

/**
 * Protected API guard. Wrap any Route Handler that requires a logged-in user:
 *
 *   export const GET = withAuth(async (req, { userId }) => { ... });
 *
 * Unauthenticated requests receive `401 { error: "unauthorized" }`.
 */
export function withAuth<Params = unknown>(
  handler: (req: Request, ctx: AuthContext & { params: Params }) => Promise<Response> | Response,
) {
  return async (req: Request, routeCtx: { params: Params }): Promise<Response> => {
    const userId = await getSessionUserId();
    if (!userId) return unauthorized();
    return handler(req, { userId, params: routeCtx?.params });
  };
}
