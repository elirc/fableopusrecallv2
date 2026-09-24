"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

/**
 * Error boundary for every page inside the app shell (a DB outage, a failed loader), so the nav
 * stays usable and the user gets a retry instead of Next's default error page.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();
  useEffect(() => {
    console.error(error);
  }, [error]);

  // `reset()` alone only re-renders the client boundary; a failed server loader must be re-fetched.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });

  return (
    <div role="alert" className="mx-auto max-w-md rounded-lg border border-red-500/40 bg-red-500/5 p-8 text-center">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-zinc-400">
        This page could not be loaded. It is usually a dropped connection or the database waking up; trying again
        normally works.
      </p>
      {error.digest ? <p className="mt-2 font-mono text-xs text-zinc-500">ref {error.digest}</p> : null}
      <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm">
        <button
          type="button"
          onClick={retry}
          disabled={retrying}
          autoFocus
          className="rounded-md bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50"
        >
          {retrying ? "Retrying…" : "Try again"}
        </button>
        <Link href="/" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
          Dashboard
        </Link>
      </div>
    </div>
  );
}
