import Link from "next/link";
import { ReviewSession } from "@/components/review/ReviewSession";
import { loadSession } from "@/lib/queries/session";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const session = await loadSession();

  if (session.cards.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-700 p-8 text-center">
        <h1 className="text-lg font-semibold">Nothing to review right now</h1>
        <p className="mt-2 text-sm text-zinc-400">
          No cards are due and today&apos;s new-card allowance is used up
          {session.newAllowance === 0 ? " (raise it in Settings if you want more)" : ""}.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm text-emerald-400 hover:underline">
          Back to dashboard
        </Link>
      </div>
    );
  }

  return <ReviewSession cards={session.cards} dueCount={session.dueCount} newCount={session.newCount} />;
}
