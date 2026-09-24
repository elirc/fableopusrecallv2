import { notFound } from "next/navigation";
import { EmptyState } from "@/components/review/EmptyState";
import { ReviewSession } from "@/components/review/ReviewSession";
import { loadSession, resolveScope } from "@/lib/queries/session";
import { isScoped, type SessionScope } from "@/lib/session";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function param(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() || undefined;
}

function reviewHref(scope: SessionScope): string {
  const qs = new URLSearchParams();
  if (scope.track) qs.set("track", scope.track);
  if (scope.lesson) qs.set("lesson", scope.lesson);
  const s = qs.toString();
  return s ? `/review?${s}` : "/review";
}

export default async function ReviewPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const scope: SessionScope = { track: param(sp.track), lesson: param(sp.lesson) };

  const scopeLabel = await resolveScope(scope);
  if (scopeLabel === null) notFound();

  const session = await loadSession(scope);

  if (session.cards.length === 0) {
    return (
      <EmptyState
        scopeLabel={scopeLabel}
        scoped={isScoped(scope)}
        cap={session.newCardsPerDay}
        newAllowance={session.newAllowance}
        newRemainingInDeck={session.newRemainingInDeck}
      />
    );
  }

  return <ReviewSession cards={session.cards} scopeLabel={scopeLabel} moreHref={reviewHref(scope)} />;
}
