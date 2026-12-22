"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { loginAction } from "../actions";
import { AuthCard, Field } from "@/ui/auth-form";

function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, undefined);
  const callbackUrl = useSearchParams().get("callbackUrl") ?? "/dashboard";
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <button
        disabled={pending}
        className="w-full rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthCard title="Sign in">
      <Suspense>
        <LoginForm />
      </Suspense>
      <p className="text-sm text-zinc-500">
        No account?{" "}
        <Link className="underline" href="/signup">
          Create one
        </Link>
      </p>
    </AuthCard>
  );
}
