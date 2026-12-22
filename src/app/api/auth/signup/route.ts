import { NextResponse } from "next/server";
import { SignupSchema } from "@/auth/validation";
import { createUser, SignupConflictError } from "@/auth/service";

/** POST /api/auth/signup — create an account. Log in afterwards via Auth.js. */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = SignupSchema.safeParse(body);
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
    const user = await createUser(parsed.data);
    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    if (err instanceof SignupConflictError) {
      return NextResponse.json(
        { error: "conflict", field: err.field, message: err.message },
        { status: 409 },
      );
    }
    throw err;
  }
}
