"use server";

import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { createUser, SignupConflictError } from "@/auth/service";
import { SignupSchema } from "@/auth/validation";

export type FormState = { error?: string } | undefined;

function safeCallback(url: FormDataEntryValue | null): string {
  const v = typeof url === "string" ? url : "";
  // Only allow same-origin relative paths.
  return v.startsWith("/") && !v.startsWith("//") ? v : "/dashboard";
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      redirectTo: safeCallback(formData.get("callbackUrl")),
    });
  } catch (err) {
    if (err instanceof AuthError) return { error: "Invalid email or password." };
    throw err; // NEXT_REDIRECT must propagate
  }
}

export async function signupAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = SignupSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    displayName: formData.get("displayName"),
    handle: formData.get("handle"),
    university: formData.get("university") || undefined,
    timezone: formData.get("timezone") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  try {
    await createUser(parsed.data);
  } catch (err) {
    if (err instanceof SignupConflictError) return { error: `That ${err.field} is already taken.` };
    throw err;
  }

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: "/dashboard",
    });
  } catch (err) {
    if (err instanceof AuthError) redirect("/login");
    throw err;
  }
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}
