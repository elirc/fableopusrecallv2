"use server";

import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { cards, cardStates, reviewLogs, userStats } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { localDayISO } from "@/lib/dates";
import { gradeState, intervalLabel, rollbackState } from "@/lib/fsrs";
import { todayBounds } from "@/lib/queries/today";
import { getSettings } from "@/lib/settings";
import { applyActivity } from "@/lib/streak";
import { xpForReview, type Rating } from "@/lib/xp";

const gradeInput = z.object({
  cardId: z.number().int().positive(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  durationMs: z.number().int().min(0).max(6 * 60 * 60 * 1000).nullable(),
});

export type GradeResult = {
  reviewLogId: number;
  xpEarned: number;
  dueISO: string;
  intervalLabel: string;
  state: number;
};

export async function gradeCard(cardId: number, rating: Rating, durationMs: number | null): Promise<GradeResult> {
  await assertAuthenticated();
  const input = gradeInput.parse({ cardId, rating, durationMs });

  const db = getDb();
  const s = await getSettings();
  const now = new Date();

  const [row] = await db
    .select({ difficulty: cards.difficulty, state: cardStates })
    .from(cards)
    .innerJoin(cardStates, eq(cardStates.cardId, cards.id))
    .where(eq(cards.id, input.cardId));
  if (!row) throw new Error(`Card ${input.cardId} not found`);

  const { nextRow, log } = gradeState(row.state, input.rating, now, s.desiredRetention);
  const xpEarned = xpForReview(input.rating, row.difficulty);

  const [stats] = await db.select().from(userStats).where(eq(userStats.id, 1));
  const streak = applyActivity(
    {
      currentStreak: stats?.currentStreak ?? 0,
      longestStreak: stats?.longestStreak ?? 0,
      lastActivityDate: stats?.lastActivityDate ?? null,
      freezeWeek: stats?.freezeWeek ?? null,
    },
    localDayISO(now, s.timezone),
  );

  // neon-http cannot hold an interactive `db.transaction`; `db.batch` sends these statements
  // in one HTTP request that Neon runs inside a single transaction, so they commit or fail together.
  const [, inserted] = await db.batch([
    db
      .update(cardStates)
      .set({
        due: nextRow.due,
        stability: nextRow.stability,
        difficulty: nextRow.difficulty,
        elapsedDays: nextRow.elapsedDays,
        scheduledDays: nextRow.scheduledDays,
        reps: nextRow.reps,
        lapses: nextRow.lapses,
        state: nextRow.state,
        lastReview: nextRow.lastReview,
      })
      .where(eq(cardStates.cardId, input.cardId)),
    db
      .insert(reviewLogs)
      .values({ ...log, durationMs: input.durationMs, xpEarned })
      .returning({ id: reviewLogs.id }),
    db
      .insert(userStats)
      .values({
        id: 1,
        xp: xpEarned,
        currentStreak: streak.currentStreak,
        longestStreak: streak.longestStreak,
        lastActivityDate: streak.lastActivityDate,
        freezeWeek: streak.freezeWeek,
      })
      .onConflictDoUpdate({
        target: userStats.id,
        set: {
          xp: sql`${userStats.xp} + ${xpEarned}`,
          currentStreak: streak.currentStreak,
          longestStreak: streak.longestStreak,
          lastActivityDate: streak.lastActivityDate,
          freezeWeek: streak.freezeWeek,
        },
      }),
  ]);

  const reviewLogId = inserted[0]?.id;
  if (reviewLogId === undefined) throw new Error("Review log insert returned no id");

  return {
    reviewLogId,
    xpEarned,
    dueISO: nextRow.due.toISOString(),
    intervalLabel: intervalLabel(now, nextRow.due),
    state: nextRow.state,
  };
}

const undoInput = z.object({
  cardId: z.number().int().positive(),
  reviewLogId: z.number().int().positive(),
});

export type UndoResult = { xpRemoved: number };

/**
 * Reverts the most recent grade of a card: restores `card_states` via ts-fsrs `rollback`, deletes the
 * log and takes its XP back. The streak is left alone. Deleting the log also means a card that was New
 * no longer counts toward today's new-card cap (`countIntroducedToday` reads review_logs).
 */
export async function undoLastReview(cardId: number, reviewLogId: number): Promise<UndoResult> {
  await assertAuthenticated();
  const input = undoInput.parse({ cardId, reviewLogId });

  const db = getDb();
  const s = await getSettings();
  const now = new Date();

  const [latest] = await db
    .select()
    .from(reviewLogs)
    .where(eq(reviewLogs.cardId, input.cardId))
    .orderBy(desc(reviewLogs.review), desc(reviewLogs.id))
    .limit(1);
  if (!latest || latest.id !== input.reviewLogId) throw new Error("Only the most recent review of a card can be undone");

  const today = todayBounds(now, s.timezone);
  if (latest.review < today.start || latest.review >= today.end) throw new Error("Only reviews from today can be undone");

  const [current] = await db.select().from(cardStates).where(eq(cardStates.cardId, input.cardId));
  if (!current) throw new Error(`Card ${input.cardId} not found`);

  const prev = rollbackState(current, latest);

  await db.batch([
    db
      .update(cardStates)
      .set({
        due: prev.due,
        stability: prev.stability,
        difficulty: prev.difficulty,
        elapsedDays: prev.elapsedDays,
        scheduledDays: prev.scheduledDays,
        reps: prev.reps,
        lapses: prev.lapses,
        state: prev.state,
        lastReview: prev.lastReview,
      })
      .where(eq(cardStates.cardId, input.cardId)),
    db.delete(reviewLogs).where(and(eq(reviewLogs.id, latest.id), eq(reviewLogs.cardId, input.cardId))),
    db
      .update(userStats)
      .set({ xp: sql`greatest(0, ${userStats.xp} - ${latest.xpEarned})` })
      .where(eq(userStats.id, 1)),
  ]);

  return { xpRemoved: latest.xpEarned };
}
