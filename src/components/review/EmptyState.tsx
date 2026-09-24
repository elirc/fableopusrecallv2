import Link from "next/link";
import { emptyReason } from "@/lib/session";

type Props = {
  scopeLabel: string;
  scoped: boolean;
  /** Daily new-card cap from settings. */
  cap: number;
  newAllowance: number;
  newRemainingInDeck: number;
};

export function EmptyState({ scopeLabel, scoped, cap, newAllowance, newRemainingInDeck }: Props) {
  const where = scoped ? scopeLabel : "your tracks";
  const reason = emptyReason({ cap, newAllowance, newRemainingInDeck });
  const detail =
    reason === "cap-zero"
      ? "New cards are turned off (the daily limit is 0). Raise it in Settings to start new cards."
      : reason === "deck-exhausted"
        ? `There are no new cards left in ${where}.`
        : reason === "allowance-exhausted"
          ? `Today's allowance of ${cap} new card${cap === 1 ? "" : "s"} is used up; ${newRemainingInDeck} more ${newRemainingInDeck === 1 ? "is" : "are"} waiting in ${where}. Raise the limit in Settings if you want more today.`
          : "";

  return (
    <div className="mx-auto max-w-md rounded-lg border border-dashed border-zinc-700 p-8 text-center">
      <h1 className="text-lg font-semibold">All caught up</h1>
      <p className="mt-2 text-sm text-zinc-400">
        {scoped ? `Nothing in ${scopeLabel} is due right now.` : "No cards are due right now."} {detail}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm">
        <Link href="/cards" className="rounded-md bg-zinc-100 px-3 py-1.5 font-medium text-zinc-900 hover:bg-white">
          Study ahead
        </Link>
        {reason === "cap-zero" || reason === "allowance-exhausted" ? (
          <Link href="/settings" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800">
            Settings
          </Link>
        ) : null}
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
