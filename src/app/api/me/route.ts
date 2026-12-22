import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { unauthorized, withAuth } from "@/auth/guard";
import { getUserById, toPublicUser } from "@/auth/service";
import { UpdateSettingsSchema } from "@/auth/validation";
import { db } from "@/db/client";
import { DEFAULT_PRIVACY_SETTINGS, users, type PrivacySettings } from "@/db/schema";
import { runOrchestratorForUser } from "@/orchestrator/engine";

export const dynamic = "force-dynamic";

/** GET /api/me — the authenticated user's profile (incl. timezone and settings). */
export const GET = withAuth(async (_req, { userId }) => {
  const user = await getUserById(userId);
  if (!user) return unauthorized("Account not found");
  return NextResponse.json({ user: toPublicUser(user) });
});

/** PATCH /api/me — update profile, buffer/notification preferences, and privacy toggles. */
export const PATCH = withAuth(async (req, { userId }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = UpdateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "validation_error",
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      },
      { status: 400 },
    );
  }

  const existing = await getUserById(userId);
  if (!existing) return unauthorized("Account not found");

  const nextPrivacy: PrivacySettings = {
    ...DEFAULT_PRIVACY_SETTINGS,
    ...existing.privacySettings,
    ...(parsed.data.privacySettings ?? {}),
  };

  const [updated] = await db
    .update(users)
    .set({
      ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
      ...(parsed.data.university !== undefined ? { university: parsed.data.university } : {}),
      ...(parsed.data.timezone !== undefined ? { timezone: parsed.data.timezone } : {}),
      privacySettings: nextPrivacy,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  if (!updated) return unauthorized("Account not found");

  // Re-run orchestrator immediately when buffer threshold changes so conflicts update visibly.
  if (parsed.data.privacySettings?.bufferMinutes !== undefined) {
    await runOrchestratorForUser(userId);
  }

  return NextResponse.json({ user: toPublicUser(updated) });
});
