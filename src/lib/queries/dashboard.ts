import { and, eq, lte, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, tracks, userStats } from "@/db/schema";
import { MATURE_STABILITY_DAYS, State } from "@/lib/fsrs";
import { activeCardsOfLesson, countActiveCardsWithState, countActiveWithState } from "@/lib/queries/predicates";
import { countIntroducedToday, todayBounds } from "@/lib/queries/today";
import { getSettings } from "@/lib/settings";
import { localDayISO } from "@/lib/dates";
import { effectiveStreak } from "@/lib/streak";
import { levelProgress } from "@/lib/xp";

export type TrackProgress = {
  id: number;
  title: string;
  total: number;
  seen: number;
  mature: number;
};

export type Dashboard = {
  dueCount: number;
  newAvailableToday: number;
  totalCards: number;
  xp: number;
  level: { level: number; into: number; needed: number };
  currentStreak: number;
  longestStreak: number;
  tracks: TrackProgress[];
};

export async function loadDashboard(): Promise<Dashboard> {
  const db = getDb();
  const s = await getSettings();
  const now = new Date();
  const dueCount = await countActiveCardsWithState(db, and(ne(cardStates.state, State.New), lte(cardStates.due, now)));
  const newCount = await countActiveCardsWithState(db, eq(cardStates.state, State.New));
  // Drives the "No cards yet" empty state: only cards a session could show count.
  const totalCards = await countActiveCardsWithState(db);
  const introducedToday = await countIntroducedToday(db, todayBounds(now, s.timezone));
  const [stats] = await db.select().from(userStats).where(eq(userStats.id, 1));

  const trackRows = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      total: countActiveWithState(),
      seen: sql<number>`count(${cards.id}) filter (where ${cardStates.state} <> ${State.New})`.mapWith(Number),
      mature: sql<number>`count(${cards.id}) filter (where ${cardStates.state} = ${State.Review} and ${cardStates.stability} >= ${MATURE_STABILITY_DAYS})`.mapWith(
        Number,
      ),
    })
    .from(tracks)
    .leftJoin(modules, eq(modules.trackId, tracks.id))
    .leftJoin(lessons, eq(lessons.moduleId, modules.id))
    .leftJoin(cards, activeCardsOfLesson())
    .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
    .groupBy(tracks.id, tracks.title, tracks.sortOrder)
    .orderBy(tracks.sortOrder, tracks.id);

  const xp = stats?.xp ?? 0;
  return {
    dueCount,
    newAvailableToday: Math.min(newCount, Math.max(0, s.newCardsPerDay - introducedToday)),
    totalCards,
    xp,
    level: levelProgress(xp),
    currentStreak: stats
      ? effectiveStreak(
          {
            currentStreak: stats.currentStreak,
            longestStreak: stats.longestStreak,
            lastActivityDate: stats.lastActivityDate,
            freezeWeek: stats.freezeWeek,
          },
          localDayISO(now, s.timezone),
        )
      : 0,
    longestStreak: stats?.longestStreak ?? 0,
    tracks: trackRows,
  };
}
