"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signupAction } from "../actions";
import { AuthCard, Field } from "@/ui/auth-form";

export default function SignupPage() {
  const [state, action, pending] = useActionState(signupAction, undefined);
  // Capture the browser's IANA timezone at submit time.
  const submit = (formData: FormData) => {
    formData.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    return action(formData);
  };

  return (
    <AuthCard title="Create account">
      <form action={submit} className="space-y-4">
        <Field label="Display name" name="displayName" autoComplete="name" />
        <Field label="Handle" name="handle" autoComplete="username" />
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field label="University" name="university" required={false} defaultValue="UT Dallas" />
        <Field label="Password" name="password" type="password" autoComplete="new-password" />
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button
          disabled={pending}
          className="w-full rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? "Creating…" : "Create account"}
        </button>
      </form>
      <p className="text-sm text-zinc-500">
        Already registered?{" "}
        <Link className="underline" href="/login">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}
