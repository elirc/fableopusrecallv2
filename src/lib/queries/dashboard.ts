import { and, count, eq, lte, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, tracks, userStats } from "@/db/schema";
import { MATURE_STABILITY_DAYS, State } from "@/lib/fsrs";
import { countIntroducedToday, todayBounds } from "@/lib/queries/today";
import { getSettings } from "@/lib/settings";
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
  const activeJoin = and(eq(cards.status, "active"));

  const [dueRow] = await db
    .select({ n: count() })
    .from(cardStates)
    .innerJoin(cards, eq(cards.id, cardStates.cardId))
    .where(and(activeJoin, ne(cardStates.state, State.New), lte(cardStates.due, now)));

  const [newRow] = await db
    .select({ n: count() })
    .from(cardStates)
    .innerJoin(cards, eq(cards.id, cardStates.cardId))
    .where(and(activeJoin, eq(cardStates.state, State.New)));

  const [totalRow] = await db.select({ n: count() }).from(cards);
  const introducedToday = await countIntroducedToday(db, todayBounds(now, s.timezone));
  const [stats] = await db.select().from(userStats).where(eq(userStats.id, 1));

  const trackRows = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      total: sql<number>`count(${cards.id})`.mapWith(Number),
      seen: sql<number>`count(${cards.id}) filter (where ${cardStates.state} <> ${State.New})`.mapWith(Number),
      mature: sql<number>`count(${cards.id}) filter (where ${cardStates.state} = ${State.Review} and ${cardStates.stability} >= ${MATURE_STABILITY_DAYS})`.mapWith(
        Number,
      ),
    })
    .from(tracks)
    .leftJoin(modules, eq(modules.trackId, tracks.id))
    .leftJoin(lessons, eq(lessons.moduleId, modules.id))
    .leftJoin(cards, and(eq(cards.lessonId, lessons.id), eq(cards.status, "active")))
    .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
    .groupBy(tracks.id, tracks.title, tracks.sortOrder)
    .orderBy(tracks.sortOrder, tracks.id);

  const xp = stats?.xp ?? 0;
  return {
    dueCount: dueRow?.n ?? 0,
    newAvailableToday: Math.min(newRow?.n ?? 0, Math.max(0, s.newCardsPerDay - introducedToday)),
    totalCards: totalRow?.n ?? 0,
    xp,
    level: levelProgress(xp),
    currentStreak: stats?.currentStreak ?? 0,
    longestStreak: stats?.longestStreak ?? 0,
    tracks: trackRows,
  };
}
