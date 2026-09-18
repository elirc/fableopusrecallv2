import { and, count, eq, gte, lt } from "drizzle-orm";
import type { Db } from "@/db";
import { reviewLogs } from "@/db/schema";
import { addDays, localDayISO, startOfLocalDayUTC } from "@/lib/dates";
import { State } from "@/lib/fsrs";

export type DayBounds = { dayISO: string; start: Date; end: Date };

export function todayBounds(now: Date, tz: string): DayBounds {
  const dayISO = localDayISO(now, tz);
  return { dayISO, start: startOfLocalDayUTC(dayISO, tz), end: startOfLocalDayUTC(addDays(dayISO, 1), tz) };
}

/** New cards first reviewed today = review_logs rows whose pre-review state was New. */
export async function countIntroducedToday(db: Db, bounds: DayBounds): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(reviewLogs)
    .where(and(eq(reviewLogs.state, State.New), gte(reviewLogs.review, bounds.start), lt(reviewLogs.review, bounds.end)));
  return row?.n ?? 0;
}
