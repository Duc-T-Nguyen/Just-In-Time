import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-bold tracking-tight">Just In Time</h1>
      <p className="max-w-md text-zinc-500">
        Your academic calendar, orchestrated — conflicts surfaced before they happen.
      </p>
      <div className="flex gap-3">
        <Link
          href="/login"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          Sign in
        </Link>
        <Link href="/signup" className="rounded-md border px-4 py-2 text-sm">
          Create account
        </Link>
      </div>
    </main>
  );
}
