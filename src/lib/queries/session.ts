import { and, asc, count, eq, lte, ne, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, tracks } from "@/db/schema";
import { createScheduler, previewSchedule, State } from "@/lib/fsrs";
import { countIntroducedToday, todayBounds } from "@/lib/queries/today";
import { buildQueue, isScoped, previewLabels, type SessionCard, type SessionScope } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export type Session = {
  cards: SessionCard[];
  dueCount: number;
  newCount: number;
  newAllowance: number;
  /** The daily new-card cap from settings (0 means new cards are off). */
  newCardsPerDay: number;
  /** Active New cards left in scope, regardless of today's allowance (drives the empty-state copy). */
  newRemainingInDeck: number;
};

/** SQL mirror of the pure `inScope` filter, so the new-card LIMIT is applied after scoping. */
function scopeWhere(scope: SessionScope): SQL | undefined {
  return and(
    scope.track ? eq(tracks.slug, scope.track) : undefined,
    scope.lesson ? eq(lessons.slug, scope.lesson) : undefined,
  );
}

/**
 * Validates a scope from the URL and returns a human label for it, or null when no track/lesson
 * matches (the page turns that into a 404). An unscoped session resolves to "All tracks".
 */
export async function resolveScope(scope: SessionScope): Promise<string | null> {
  if (!isScoped(scope)) return "All tracks";
  const db = getDb();
  if (!scope.lesson) {
    const [track] = await db.select({ title: tracks.title }).from(tracks).where(eq(tracks.slug, scope.track ?? ""));
    return track?.title ?? null;
  }
  const rows = await db
    .select({ lessonTitle: lessons.title, trackTitle: tracks.title })
    .from(lessons)
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .innerJoin(tracks, eq(tracks.id, modules.trackId))
    .where(scopeWhere(scope))
    .limit(2);
  const [first] = rows;
  if (!first) return null;
  return rows.length === 1 ? `${first.trackTitle} › ${first.lessonTitle}` : first.lessonTitle;
}

export async function loadSession(scope: SessionScope = {}): Promise<Session> {
  const db = getDb();
  const s = await getSettings();
  const now = new Date();

  const selection = {
    card: cards,
    state: cardStates,
    lessonTitle: lessons.title,
    moduleTitle: modules.title,
    trackTitle: tracks.title,
    trackSlug: tracks.slug,
    lessonSlug: lessons.slug,
  };
  const joined = () =>
    db
      .select(selection)
      .from(cards)
      .innerJoin(cardStates, eq(cardStates.cardId, cards.id))
      .innerJoin(lessons, eq(lessons.id, cards.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .innerJoin(tracks, eq(tracks.id, modules.trackId));

  const newWhere = and(eq(cards.status, "active"), eq(cardStates.state, State.New), scopeWhere(scope));
  const [introducedToday, due, [remaining]] = await Promise.all([
    countIntroducedToday(db, todayBounds(now, s.timezone)),
    joined()
      .where(and(eq(cards.status, "active"), ne(cardStates.state, State.New), lte(cardStates.due, now), scopeWhere(scope)))
      .orderBy(asc(cardStates.due), asc(cards.id)),
    db
      .select({ n: count() })
      .from(cards)
      .innerJoin(cardStates, eq(cardStates.cardId, cards.id))
      .innerJoin(lessons, eq(lessons.id, cards.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .innerJoin(tracks, eq(tracks.id, modules.trackId))
      .where(newWhere),
  ]);
  const newAllowance = Math.max(0, s.newCardsPerDay - introducedToday);
  const newRemainingInDeck = remaining?.n ?? 0;

  const fresh =
    newAllowance > 0 && newRemainingInDeck > 0
      ? await joined()
          .where(newWhere)
          .orderBy(asc(tracks.sortOrder), asc(modules.sortOrder), asc(lessons.sortOrder), asc(cards.id))
          .limit(newAllowance)
      : [];

  // One scheduler per request, built from settings so maximumIntervalDays applies too.
  const scheduler = createScheduler(s);
  const toSessionCard = (row: (typeof due)[number]): SessionCard => {
    const preview = previewSchedule(scheduler, row.state, now);
    return {
      card: {
        id: row.card.id,
        type: row.card.type,
        prompt: row.card.prompt,
        answer: row.card.answer,
        explanation: row.card.explanation,
        payload: row.card.payload,
        tags: row.card.tags,
        difficulty: row.card.difficulty,
      },
      state: {
        state: row.state.state,
        reps: row.state.reps,
        lapses: row.state.lapses,
        dueISO: row.state.due.toISOString(),
      },
      lessonTitle: row.lessonTitle,
      moduleTitle: row.moduleTitle,
      trackTitle: row.trackTitle,
      trackSlug: row.trackSlug,
      lessonSlug: row.lessonSlug,
      previewLabels: previewLabels(preview, now),
    };
  };

  const queue = buildQueue({
    due: due.map(toSessionCard),
    fresh: fresh.map(toSessionCard),
    cap: s.newCardsPerDay,
    introducedToday, // global: the daily cap is shared by every scope
    scope,
    placeOf: (c) => c,
  });

  return {
    cards: queue,
    dueCount: due.length,
    newCount: queue.length - due.length,
    newAllowance,
    newCardsPerDay: s.newCardsPerDay,
    newRemainingInDeck,
  };
}
