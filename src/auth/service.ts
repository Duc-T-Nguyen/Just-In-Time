import { eq, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { users, type User } from "@/db/schema";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./password";
import type { SignupInput } from "./validation";

/** Public profile shape — never includes password_hash or push_subscription. */
export type PublicUser = Pick<
  User,
  | "id"
  | "email"
  | "displayName"
  | "handle"
  | "university"
  | "timezone"
  | "avatarUrl"
  | "privacySettings"
  | "createdAt"
>;

export function toPublicUser(u: User): PublicUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    handle: u.handle,
    university: u.university,
    timezone: u.timezone,
    avatarUrl: u.avatarUrl,
    privacySettings: u.privacySettings,
    createdAt: u.createdAt,
  };
}

export class SignupConflictError extends Error {
  constructor(public readonly field: "email" | "handle") {
    super(`${field} is already taken`);
  }
}

export async function createUser(input: SignupInput): Promise<PublicUser> {
  const existing = await db
    .select({ email: users.email, handle: users.handle })
    .from(users)
    .where(
      or(
        sql`lower(${users.email}) = ${input.email.toLowerCase()}`,
        sql`lower(${users.handle}) = ${input.handle.toLowerCase()}`,
      ),
    )
    .limit(1);
  const clash = existing[0];
  if (clash) {
    throw new SignupConflictError(
      clash.email.toLowerCase() === input.email.toLowerCase() ? "email" : "handle",
    );
  }

  try {
    const [created] = await db
      .insert(users)
      .values({
        email: input.email.toLowerCase(),
        displayName: input.displayName,
        handle: input.handle,
        university: input.university,
        timezone: input.timezone,
        passwordHash: await hashPassword(input.password),
      })
      .returning();
    if (!created) throw new Error("Failed to create user");
    return toPublicUser(created);
  } catch (err) {
    // Race: unique index violated between the check and the insert.
    if (typeof err === "object" && err && "code" in err && err.code === "23505") {
      const detail = String((err as { constraint?: string }).constraint ?? "");
      throw new SignupConflictError(detail.includes("handle") ? "handle" : "email");
    }
    throw err;
  }
}

export async function verifyCredentials(email: string, password: string): Promise<User | null> {
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
    .limit(1);
  if (!user) {
    await verifyPassword(password, DUMMY_HASH);
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

export async function getUserById(id: string): Promise<User | null> {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user ?? null;
}
