import { and, asc, count, eq, gte, lt, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cards, cardStates, lessons, modules, reviewLogs, tracks, userStats } from "@/db/schema";
import { addDays, localDayISO, startOfLocalDayUTC } from "@/lib/dates";
import { State } from "@/lib/fsrs";
import { activeCards, activeCardsOfLesson, countActiveWithState, withState } from "@/lib/queries/predicates";
import { getSettings } from "@/lib/settings";
import {
  FORECAST_DAYS,
  HEATMAP_WEEKS,
  MATURE_INTERVAL_DAYS,
  averageGradeByWeekday,
  buildForecast,
  buildHeatmap,
  countByLocalDay,
  countDueByLocalDay,
  heatmapStart,
  percent,
  totalDurationMs,
  type ForecastDay,
  type Heatmap,
  type WeekdayGrade,
} from "@/lib/stats";

export type TrackMaturity = { slug: string; title: string; total: number; mature: number; pct: number };

export type Stats = {
  todayISO: string;
  heatmap: Heatmap;
  forecast: ForecastDay[];
  weekdays: WeekdayGrade[];
  tracks: TrackMaturity[];
  ratings: Record<1 | 2 | 3 | 4, number>;
  states: Record<0 | 1 | 2 | 3, number>;
  xp: number;
  totalReviews: number;
  totalTimeMs: number;
  windowTimeMs: number;
};

export async function loadStats(): Promise<Stats> {
  const db = getDb();
  const { timezone: tz } = await getSettings();
  const now = new Date();
  const todayISO = localDayISO(now, tz);
  const since = startOfLocalDayUTC(heatmapStart(todayISO, HEATMAP_WEEKS), tz);
  const forecastEnd = startOfLocalDayUTC(addDays(todayISO, FORECAST_DAYS), tz);

  // Heatmap + weekday grades: the 12-week window is small for a single user, so fetch the
  // rows and bucket them by local day in pure, DST-tested helpers (src/lib/stats.ts).
  const windowRows = await db
    .select({ review: reviewLogs.review, rating: reviewLogs.rating, durationMs: reviewLogs.durationMs })
    .from(reviewLogs)
    .where(gte(reviewLogs.review, since));

  // Forecast: scheduled (non-new) active cards due before the end of the 14-day window.
  const dueRows = await db
    .select({ due: cardStates.due })
    .from(cardStates)
    .innerJoin(cards, withState())
    .where(and(activeCards(), ne(cardStates.state, State.New), lt(cardStates.due, forecastEnd)));

  const trackRows = await db
    .select({
      slug: tracks.slug,
      title: tracks.title,
      // Studyable cards only (active with a state row), matching the dashboard and tracks pages.
      total: countActiveWithState(),
      mature: sql<number>`count(${cardStates.cardId}) filter (where ${cardStates.scheduledDays} >= ${MATURE_INTERVAL_DAYS})`.mapWith(
        Number,
      ),
    })
    .from(tracks)
    .innerJoin(modules, eq(modules.trackId, tracks.id))
    .innerJoin(lessons, eq(lessons.moduleId, modules.id))
    .innerJoin(cards, activeCardsOfLesson())
    .leftJoin(cardStates, withState())
    .groupBy(tracks.id, tracks.slug, tracks.title, tracks.sortOrder)
    .orderBy(asc(tracks.sortOrder), asc(tracks.id));

  const ratingRows = await db
    .select({ rating: reviewLogs.rating, n: count() })
    .from(reviewLogs)
    .groupBy(reviewLogs.rating);
  const ratings: Stats["ratings"] = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const r of ratingRows) if (r.rating >= 1 && r.rating <= 4) ratings[r.rating as 1 | 2 | 3 | 4] = r.n;

  const stateRows = await db
    .select({ state: cardStates.state, n: sql<number>`count(*)`.mapWith(Number) })
    .from(cardStates)
    .innerJoin(cards, withState())
    .where(activeCards())
    .groupBy(cardStates.state);
  const states: Stats["states"] = { [State.New]: 0, [State.Learning]: 0, [State.Review]: 0, [State.Relearning]: 0 };
  for (const r of stateRows) if (r.state >= 0 && r.state <= 3) states[r.state as 0 | 1 | 2 | 3] = r.n;

  const [time] = await db
    .select({ ms: sql<number>`coalesce(sum(${reviewLogs.durationMs}), 0)`.mapWith(Number) })
    .from(reviewLogs);

  const [stats] = await db.select({ xp: userStats.xp }).from(userStats).where(eq(userStats.id, 1));

  return {
    todayISO,
    heatmap: buildHeatmap(countByLocalDay(windowRows, tz), todayISO, HEATMAP_WEEKS),
    forecast: buildForecast(
      countDueByLocalDay(
        dueRows.map((r) => r.due),
        tz,
      ),
      todayISO,
      FORECAST_DAYS,
    ),
    weekdays: averageGradeByWeekday(windowRows, tz),
    tracks: trackRows.map((t) => ({ ...t, pct: percent(t.mature, t.total) })),
    ratings,
    states,
    xp: stats?.xp ?? 0,
    totalReviews: Object.values(ratings).reduce((a, b) => a + b, 0),
    totalTimeMs: time?.ms ?? 0,
    windowTimeMs: totalDurationMs(windowRows),
  };
}
