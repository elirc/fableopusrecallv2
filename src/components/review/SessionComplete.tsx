import Link from "next/link";

export type Summary = { reviewed: number; xp: number; again: number };

type Props = { summary: Summary; moreHref: string; canUndo: boolean; pending: boolean; onUndo: () => void };

export function SessionComplete({ summary, moreHref, canUndo, pending, onUndo }: Props) {
  return (
    <div className="mx-auto max-w-md space-y-5 rounded-lg border border-zinc-800 bg-zinc-900 p-6 text-center">
      <h1 className="text-xl font-semibold">Session complete</h1>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <div className="text-2xl font-semibold">{summary.reviewed}</div>
          <div className="text-xs text-zinc-500">reviewed</div>
        </div>
        <div>
          <div className="text-2xl font-semibold text-emerald-400">+{summary.xp}</div>
          <div className="text-xs text-zinc-500">XP</div>
        </div>
        <div>
          <div className="text-2xl font-semibold text-red-400">{summary.again}</div>
          <div className="text-xs text-zinc-500">again</div>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-3 text-sm">
        <Link href="/" className="rounded-md bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white">
          Dashboard
        </Link>
        <Link href={moreHref} className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
          Check for more
        </Link>
        {canUndo ? (
          <button
            type="button"
            onClick={onUndo}
            disabled={pending}
            className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            Undo last (z)
          </button>
        ) : null}
      </div>
    </div>
  );
}
