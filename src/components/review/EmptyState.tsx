import Link from "next/link";

type Props = { scopeLabel: string; scoped: boolean; newAllowance: number };

export function EmptyState({ scopeLabel, scoped, newAllowance }: Props) {
  return (
    <div className="mx-auto max-w-md rounded-lg border border-dashed border-zinc-700 p-8 text-center">
      <h1 className="text-lg font-semibold">All caught up</h1>
      <p className="mt-2 text-sm text-zinc-400">
        {scoped ? `Nothing in ${scopeLabel} is due right now` : "No cards are due right now"}
        {newAllowance === 0
          ? " and today's new-card allowance is used up (raise it in Settings if you want more)."
          : scoped
            ? " and it has no new cards left to introduce."
            : " and there are no new cards left to introduce."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm">
        <Link href="/cards" className="rounded-md bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white">
          Study ahead
        </Link>
        {scoped ? (
          <Link href="/review" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
            Review everything
          </Link>
        ) : null}
        <Link href="/" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
          Dashboard
        </Link>
      </div>
    </div>
  );
}
