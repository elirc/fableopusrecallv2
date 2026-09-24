import { addDays, localDayISO } from "@/lib/dates";

/** One review log reduced to what the stats page needs. */
export type ReviewPoint = { review: Date; rating: number; durationMs: number | null };

export const HEATMAP_WEEKS = 12;
export const FORECAST_DAYS = 14;
/** A card counts as mature once its scheduled interval reaches this many days (Anki's convention). */
export const MATURE_INTERVAL_DAYS = 21;

export type HeatBucket = 0 | 1 | 2 | 3 | 4;
export type HeatCell = { dayISO: string; count: number; bucket: HeatBucket; future: boolean };
export type Heatmap = { weeks: HeatCell[][]; max: number; total: number; activeDays: number };

/** ISO weekday of a "YYYY-MM-DD" day: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(dayISO: string): number {
  const [y, m, d] = dayISO.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** Count reviews per local day in `tz`. */
export function countByLocalDay(points: readonly Pick<ReviewPoint, "review">[], tz: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of points) {
    const day = localDayISO(p.review, tz);
    out.set(day, (out.get(day) ?? 0) + 1);
  }
  return out;
}

/** 0 for no reviews, otherwise 1..4 by quarter of the busiest day. */
export function heatBucket(count: number, max: number): HeatBucket {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4))) as HeatBucket;
}

/** The Monday on or before `dayISO`. */
export function startOfWeek(dayISO: string): string {
  return addDays(dayISO, -(isoWeekday(dayISO) - 1));
}

/** First local day covered by a heatmap whose last column is the week of `todayISO`. */
export function heatmapStart(todayISO: string, weeks = HEATMAP_WEEKS): string {
  return addDays(startOfWeek(todayISO), -7 * (weeks - 1));
}

/**
 * `weeks` columns of 7 days (Monday first), the last column containing `todayISO`.
 * Days after today are marked `future` and always have bucket 0.
 */
export function buildHeatmap(counts: ReadonlyMap<string, number>, todayISO: string, weeks = HEATMAP_WEEKS): Heatmap {
  const start = heatmapStart(todayISO, weeks);
  let max = 0;
  let total = 0;
  let activeDays = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(start, i);
    if (day > todayISO) break;
    const n = counts.get(day) ?? 0;
    max = Math.max(max, n);
    total += n;
    if (n > 0) activeDays++;
  }
  const cols: HeatCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatCell[] = [];
    for (let d = 0; d < 7; d++) {
      const dayISO = addDays(start, w * 7 + d);
      const future = dayISO > todayISO;
      const count = future ? 0 : (counts.get(dayISO) ?? 0);
      col.push({ dayISO, count, bucket: future ? 0 : heatBucket(count, max), future });
    }
    cols.push(col);
  }
  return { weeks: cols, max, total, activeDays };
}

export type ForecastDay = { dayISO: string; due: number };

/** Local day in `tz` of each due instant, counted. */
export function countDueByLocalDay(dues: readonly Date[], tz: string): Map<string, number> {
  return countByLocalDay(
    dues.map((review) => ({ review })),
    tz,
  );
}

/**
 * Due cards per local day for `days` days starting today. Anything due before today
 * (overdue) is folded into today, since that is when it will actually be reviewed.
 */
export function buildForecast(dueByDay: ReadonlyMap<string, number>, todayISO: string, days = FORECAST_DAYS): ForecastDay[] {
  const out: ForecastDay[] = [];
  const index = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const dayISO = addDays(todayISO, i);
    index.set(dayISO, i);
    out.push({ dayISO, due: 0 });
  }
  if (out.length === 0) return out;
  for (const [day, n] of dueByDay) {
    if (day <= todayISO) out[0].due += n;
    else {
      const i = index.get(day);
      if (i !== undefined) out[i].due += n;
    }
  }
  return out;
}

export type WeekdayGrade = { weekday: number; label: string; reviews: number; avg: number | null };

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Mean rating (1..4) per local weekday in `tz`, Monday first. */
export function averageGradeByWeekday(
  points: readonly Pick<ReviewPoint, "review" | "rating">[],
  tz: string,
): WeekdayGrade[] {
  const sums = Array.from({ length: 7 }, () => ({ n: 0, sum: 0 }));
  for (const p of points) {
    if (p.rating < 1 || p.rating > 4) continue;
    const wd = isoWeekday(localDayISO(p.review, tz));
    sums[wd - 1].n++;
    sums[wd - 1].sum += p.rating;
  }
  return sums.map((s, i) => ({
    weekday: i + 1,
    label: WEEKDAY_LABELS[i],
    reviews: s.n,
    avg: s.n > 0 ? Math.round((s.sum / s.n) * 100) / 100 : null,
  }));
}

/** Sum of recorded durations; null durations (older logs) count as zero. */
export function totalDurationMs(points: readonly Pick<ReviewPoint, "durationMs">[]): number {
  let t = 0;
  for (const p of points) if (p.durationMs && p.durationMs > 0) t += p.durationMs;
  return t;
}

/** "3h 12m", "12m", "45s", "0m". */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return totalSec > 0 ? `${totalSec}s` : "0m";
}

/** Whole-number percentage, 0 when there is nothing to divide by. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}
