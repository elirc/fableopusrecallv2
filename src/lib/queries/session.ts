import { and, asc, eq, lte, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, tracks } from "@/db/schema";
import { previewSchedule, State } from "@/lib/fsrs";
import { countIntroducedToday, todayBounds } from "@/lib/queries/today";
import { buildQueue, type SessionCard } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export type Session = {
  cards: SessionCard[];
  dueCount: number;
  newCount: number;
  newAllowance: number;
};

export async function loadSession(): Promise<Session> {
  const db = getDb();
  const s = await getSettings();
  const now = new Date();

  const selection = {
    card: cards,
    state: cardStates,
    lessonTitle: lessons.title,
    moduleTitle: modules.title,
    trackTitle: tracks.title,
  };
  const joined = () =>
    db
      .select(selection)
      .from(cards)
      .innerJoin(cardStates, eq(cardStates.cardId, cards.id))
      .innerJoin(lessons, eq(lessons.id, cards.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .innerJoin(tracks, eq(tracks.id, modules.trackId));

  const introducedToday = await countIntroducedToday(db, todayBounds(now, s.timezone));
  const newAllowance = Math.max(0, s.newCardsPerDay - introducedToday);

  const due = await joined()
    .where(and(eq(cards.status, "active"), ne(cardStates.state, State.New), lte(cardStates.due, now)))
    .orderBy(asc(cardStates.due), asc(cards.id));

  const fresh =
    newAllowance > 0
      ? await joined()
          .where(and(eq(cards.status, "active"), eq(cardStates.state, State.New)))
          .orderBy(asc(tracks.sortOrder), asc(modules.sortOrder), asc(lessons.sortOrder), asc(cards.id))
          .limit(newAllowance)
      : [];

  const toSessionCard = (row: (typeof due)[number]): SessionCard => {
    const preview = previewSchedule(row.state, now, s.desiredRetention);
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
      previewLabels: {
        1: preview[1].intervalLabel,
        2: preview[2].intervalLabel,
        3: preview[3].intervalLabel,
        4: preview[4].intervalLabel,
      },
    };
  };

  const queue = buildQueue({
    due: due.map(toSessionCard),
    fresh: fresh.map(toSessionCard),
    cap: s.newCardsPerDay,
    introducedToday,
  });

  return { cards: queue, dueCount: due.length, newCount: queue.length - due.length, newAllowance };
}
