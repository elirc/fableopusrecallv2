import { addDays } from "@/lib/dates";

export type StreakStats = {
  currentStreak: number;
  longestStreak: number;
  lastActivityDate: string | null;
  freezeWeek: string | null;
};

const DAY_MS = 86_400_000;

function parseDay(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseDay(toISO) - parseDay(fromISO)) / DAY_MS);
}

/** ISO-8601 week key, e.g. "2026-W38". */
export function isoWeekKey(dayISO: string): string {
  const d = new Date(parseDay(dayISO));
  const dayOfWeek = d.getUTCDay() || 7; // Monday=1 .. Sunday=7
  d.setUTCDate(d.getUTCDate() + 4 - dayOfWeek); // Thursday of this ISO week
  const isoYear = d.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

/** ISO week of the day a freeze would excuse when activity resumes on `todayISO` after one missed day. */
function missedDayWeek(todayISO: string): string {
  return isoWeekKey(addDays(todayISO, -1));
}

/**
 * Same day, or an earlier day (possible after a time-zone change westwards): unchanged.
 * Consecutive day: +1. Exactly one missed day and the weekly freeze for the missed day's
 * ISO week is unused: +1 and consume that week's freeze. Otherwise: reset to 1.
 */
export function applyActivity(stats: StreakStats, todayISO: string): StreakStats {
  const gap = stats.lastActivityDate ? daysBetween(stats.lastActivityDate, todayISO) : null;
  if (gap !== null && gap <= 0) return stats;

  const week = missedDayWeek(todayISO);
  let currentStreak: number;
  let freezeWeek = stats.freezeWeek;

  if (gap === 1) {
    currentStreak = stats.currentStreak + 1;
  } else if (gap === 2 && stats.freezeWeek !== week) {
    currentStreak = stats.currentStreak + 1;
    freezeWeek = week;
  } else {
    currentStreak = 1;
  }

  return {
    currentStreak,
    longestStreak: Math.max(stats.longestStreak, currentStreak),
    lastActivityDate: todayISO,
    freezeWeek,
  };
}

/**
 * The streak to display on `todayISO` without recording activity: `currentStreak` while it
 * can still be continued today (active today or yesterday, or exactly one missed day whose
 * week's freeze is unused), else 0. Mirrors `applyActivity`'s rules.
 */
export function effectiveStreak(stats: StreakStats, todayISO: string): number {
  if (!stats.lastActivityDate) return 0;
  const gap = daysBetween(stats.lastActivityDate, todayISO);
  if (gap <= 1) return stats.currentStreak;
  if (gap === 2 && stats.freezeWeek !== missedDayWeek(todayISO)) return stats.currentStreak;
  return 0;
}
