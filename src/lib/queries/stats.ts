import { count, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, reviewLogs, userStats } from "@/db/schema";
import { addDays, localDayISO, startOfLocalDayUTC } from "@/lib/dates";
import { State } from "@/lib/fsrs";
import { getSettings } from "@/lib/settings";

export type Stats = {
  days: { dayISO: string; reviews: number }[];
  ratings: Record<1 | 2 | 3 | 4, number>;
  states: Record<0 | 1 | 2 | 3, number>;
  xp: number;
  totalReviews: number;
};

const DAYS = 30;

export async function loadStats(): Promise<Stats> {
  const db = getDb();
  const s = await getSettings();
  const now = new Date();
  const today = localDayISO(now, s.timezone);
  const firstDay = addDays(today, -(DAYS - 1));
  const since = startOfLocalDayUTC(firstDay, s.timezone);

  const recent = await db.select({ review: reviewLogs.review }).from(reviewLogs).where(gte(reviewLogs.review, since));
  const perDay = new Map<string, number>();
  for (let i = 0; i < DAYS; i++) perDay.set(addDays(firstDay, i), 0);
  for (const r of recent) {
    const day = localDayISO(r.review, s.timezone);
    if (perDay.has(day)) perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }

  const ratingRows = await db
    .select({ rating: reviewLogs.rating, n: count() })
    .from(reviewLogs)
    .groupBy(reviewLogs.rating);
  const ratings: Stats["ratings"] = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const r of ratingRows) if (r.rating >= 1 && r.rating <= 4) ratings[r.rating as 1 | 2 | 3 | 4] = r.n;

  const stateRows = await db
    .select({ state: cardStates.state, n: sql<number>`count(*)`.mapWith(Number) })
    .from(cardStates)
    .innerJoin(cards, eq(cards.id, cardStates.cardId))
    .where(eq(cards.status, "active"))
    .groupBy(cardStates.state);
  const states: Stats["states"] = { [State.New]: 0, [State.Learning]: 0, [State.Review]: 0, [State.Relearning]: 0 };
  for (const r of stateRows) if (r.state >= 0 && r.state <= 3) states[r.state as 0 | 1 | 2 | 3] = r.n;

  const [stats] = await db.select({ xp: userStats.xp }).from(userStats).where(eq(userStats.id, 1));

  return {
    days: [...perDay.entries()].map(([dayISO, reviews]) => ({ dayISO, reviews })),
    ratings,
    states,
    xp: stats?.xp ?? 0,
    totalReviews: Object.values(ratings).reduce((a, b) => a + b, 0),
  };
}
