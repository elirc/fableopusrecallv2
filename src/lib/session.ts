import type { CardPayload, CardType } from "@/db/schema";
import type { Rating } from "@/lib/xp";

export type SessionCard = {
  card: {
    id: number;
    type: CardType;
    prompt: string;
    answer: string;
    explanation: string;
    payload: CardPayload;
    tags: string[];
    difficulty: number;
  };
  state: { state: number; reps: number; lapses: number; dueISO: string };
  lessonTitle: string;
  moduleTitle: string;
  trackTitle: string;
  trackSlug: string;
  lessonSlug: string;
  previewLabels: Record<Rating, string>;
};

/** Restricts a session to one track and/or one lesson (lesson slugs are unique per module only). */
export type SessionScope = { track?: string; lesson?: string };
export type Placement = { trackSlug: string; lessonSlug: string };

export function isScoped(scope: SessionScope | undefined): scope is SessionScope {
  return Boolean(scope && (scope.track || scope.lesson));
}

export function inScope(place: Placement, scope: SessionScope): boolean {
  return (!scope.track || place.trackSlug === scope.track) && (!scope.lesson || place.lessonSlug === scope.lesson);
}

type BaseQueueInput<T> = { due: T[]; fresh: T[]; cap: number; introducedToday: number };
export type QueueInput<T> = BaseQueueInput<T> &
  ({ scope?: undefined } | { scope: SessionScope; placeOf: (item: T) => Placement });

/**
 * Due cards first (never capped), then new cards up to today's remaining allowance.
 * A scope only filters which cards are eligible; the new-card cap stays global
 * (`introducedToday` counts new cards from every scope).
 */
export function buildQueue<T>(input: QueueInput<T>): T[] {
  const { cap, introducedToday } = input;
  const keep = input.scope && isScoped(input.scope) ? filterScope(input.scope, input.placeOf) : () => true;
  const due = input.due.filter(keep);
  const fresh = input.fresh.filter(keep);
  const remaining = Math.max(0, cap - introducedToday);
  return [...due, ...fresh.slice(0, remaining)];
}

function filterScope<T>(scope: SessionScope, placeOf: (item: T) => Placement) {
  return (item: T) => inScope(placeOf(item), scope);
}
