import type { CardPayload, CardType } from "@/db/schema";
import type { SchedulePreview } from "@/lib/fsrs";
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

// ---------------------------------------------------------------------------------------------
// Interval labels (R3.9)

/**
 * Human label for a scheduling interval, exact to the minute below an hour ("<1m", "1m", "5m",
 * "59m"), so Again and Hard on a new card are distinguishable; then hours, days, months, years.
 * The one interval formatter: `intervalLabel` in fsrs.ts delegates here. It lives in this module
 * (no runtime imports) so client components can use it without pulling in ts-fsrs.
 */
export function formatInterval(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.round(days / 365)}y`;
}

/** Grade-button labels for a schedule preview computed at `now`. */
export function previewLabels(preview: SchedulePreview, now: Date): Record<Rating, string> {
  const label = (r: Rating) => formatInterval(preview[r].due.getTime() - now.getTime());
  return { 1: label(1), 2: label(2), 3: label(3), 4: label(4) };
}

/** Countdown for the "next card in …" gate: seconds under a minute, then whole minutes (rounded up). */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.ceil(s / 60)}m`;
}

// ---------------------------------------------------------------------------------------------
// Re-queueing learning cards within a session (R3.1)

/** A graded card comes back in this session when it is due again within this horizon. */
export const REQUEUE_HORIZON_MS = 20 * 60_000;
/** A re-queued card never returns before at least this many other cards have been shown. */
export const REQUEUE_MIN_GAP = 3;

export function shouldRequeue(dueMs: number, nowMs: number): boolean {
  return dueMs - nowMs <= REQUEUE_HORIZON_MS;
}

/**
 * Inserts `item` into the remaining queue at the position where its due time falls (before the
 * first card due later), but never earlier than `minIndex` (clamped to the queue length). Cards
 * loaded from the server are already due, so a learning card lands after them and in due order
 * among other re-queued learning cards. Pure: returns a new array.
 */
export function insertByDue<T>(queue: readonly T[], item: T, dueOf: (t: T) => number, minIndex = REQUEUE_MIN_GAP): T[] {
  const due = dueOf(item);
  const start = Math.min(Math.max(0, minIndex), queue.length);
  let at = queue.length;
  for (let i = start; i < queue.length; i++) {
    if (dueOf(queue[i]) > due) {
      at = i;
      break;
    }
  }
  return [...queue.slice(0, at), item, ...queue.slice(at)];
}

/**
 * Milliseconds to wait before the front card may be shown, or 0 when it is ready. Only cards
 * re-queued in this session can be early (server-loaded cards are due by construction).
 */
export function waitForFront(front: { dueMs: number; requeued: boolean } | undefined, nowMs: number): number {
  if (!front || !front.requeued) return 0;
  return Math.max(0, front.dueMs - nowMs);
}

/** Undo puts the card back at the front and drops any re-queued copy of it further back. */
export function queueAfterUndo<T>(queue: readonly T[], item: T, idOf: (t: T) => number): T[] {
  const id = idOf(item);
  return [item, ...queue.filter((c) => idOf(c) !== id)];
}

// ---------------------------------------------------------------------------------------------
// Empty-session copy (R3.9, F13)

export type EmptyReason = "cap-zero" | "deck-exhausted" | "allowance-exhausted" | "none";

/**
 * Why a session has no new cards: the daily cap is 0, there are no New cards left in scope
 * (raising the cap would not help), or today's allowance is used up while New cards remain.
 */
export function emptyReason(input: { cap: number; newAllowance: number; newRemainingInDeck: number }): EmptyReason {
  if (input.cap <= 0) return "cap-zero";
  if (input.newRemainingInDeck <= 0) return "deck-exhausted";
  if (input.newAllowance <= 0) return "allowance-exhausted";
  return "none";
}
