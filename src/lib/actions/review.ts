"use server";

import { and, desc, eq, exists, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { cards, cardStates, reviewLogs, userStats } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { localDayISO } from "@/lib/dates";
import { createScheduler, gradeState, previewSchedule, rollbackState, type CardStateRow } from "@/lib/fsrs";
import { todayBounds } from "@/lib/queries/today";
import { previewLabels } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { applyActivity } from "@/lib/streak";
import { xpForReview, type Rating } from "@/lib/xp";

const gradeInput = z.object({
  cardId: z.number().int().positive(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  durationMs: z.number().int().min(0).max(6 * 60 * 60 * 1000).nullable(),
  expectedReps: z.number().int().min(0),
});

export type GradeSuccess = {
  stale: false;
  reviewLogId: number;
  xpEarned: number;
  /** The new `card_states` row; the client re-queues the card when it is due again soon. */
  nextState: CardStateRow;
  /** Grade-button labels for the next showing of this card, computed from `nextState`. */
  previewLabels: Record<Rating, string>;
  dueISO: string;
};

/**
 * The grade was not applied: the card's `reps` no longer matches what the client saw (another tab,
 * a replayed request) or the card is no longer active (flagged/retired). No log, no XP.
 */
export type GradeStale = { stale: true; reason: "reps" | "inactive" };

export type GradeResult = GradeSuccess | GradeStale;

function stateColumns(row: CardStateRow) {
  return {
    due: row.due,
    stability: row.stability,
    difficulty: row.difficulty,
    elapsedDays: row.elapsedDays,
    scheduledDays: row.scheduledDays,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state,
    lastReview: row.lastReview,
  };
}

export async function gradeCard(
  cardId: number,
  rating: Rating,
  durationMs: number | null,
  expectedReps: number,
): Promise<GradeResult> {
  await assertAuthenticated();
  const input = gradeInput.parse({ cardId, rating, durationMs, expectedReps });

  const db = getDb();
  const now = new Date();

  const [s, [row], [stats]] = await Promise.all([
    getSettings(),
    db
      .select({ contentDifficulty: cards.difficulty, status: cards.status, state: cardStates })
      .from(cards)
      .innerJoin(cardStates, eq(cardStates.cardId, cards.id))
      .where(eq(cards.id, input.cardId)),
    db.select().from(userStats).where(eq(userStats.id, 1)),
  ]);
  if (!row) throw new Error(`Card ${input.cardId} not found`);
  if (row.status !== "active") return { stale: true, reason: "inactive" };
  if (row.state.reps !== input.expectedReps) return { stale: true, reason: "reps" };

  // One scheduler per request (grade + next preview), built from settings so maximumIntervalDays applies.
  const scheduler = createScheduler(s);
  const { nextRow, log } = gradeState(scheduler, row.state, input.rating, now);
  const xpEarned = xpForReview(input.rating, row.contentDifficulty);
  const streak = applyActivity(
    {
      currentStreak: stats?.currentStreak ?? 0,
      longestStreak: stats?.longestStreak ?? 0,
      lastActivityDate: stats?.lastActivityDate ?? null,
      freezeWeek: stats?.freezeWeek ?? null,
    },
    localDayISO(now, s.timezone),
  );

  // Round-trip 1: the compare-and-set. The read above can be stale by the time we write (another
  // tab, a replayed POST), so the update only applies when `reps` is still what the client saw and
  // the card is still active. Why two round-trips: neon-http has no interactive transaction, and a
  // `db.batch` is one non-interactive transaction whose later statements cannot be made
  // conditional on an earlier statement's row count. Checking `.returning()` first and only then
  // sending the log + XP batch keeps a stale grade from writing anything at all.
  // (A single `WITH upd AS (UPDATE … RETURNING) INSERT … SELECT FROM upd` CTE would be one trip,
  // but the user_stats upsert would need the same gating; not worth raw SQL for a one-user app.)
  const applied = await db
    .update(cardStates)
    .set(stateColumns(nextRow))
    .where(
      and(
        eq(cardStates.cardId, input.cardId),
        eq(cardStates.reps, input.expectedReps),
        exists(db.select({ one: sql`1` }).from(cards).where(and(eq(cards.id, cardStates.cardId), eq(cards.status, "active")))),
      ),
    )
    .returning({ cardId: cardStates.cardId });
  if (applied.length === 0) return { stale: true, reason: "reps" };

  // Round-trip 2: log + XP/streak, atomic with each other (`db.batch` runs in one Neon transaction).
  let reviewLogId: number | undefined;
  try {
    const [inserted] = await db.batch([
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
    reviewLogId = inserted[0]?.id;
  } catch (err) {
    // Best-effort compensation so the client's retry (same expectedReps) is not rejected as stale:
    // put the pre-grade state back, but only if nobody has moved the card on since.
    await db
      .update(cardStates)
      .set(stateColumns(row.state))
      .where(and(eq(cardStates.cardId, input.cardId), eq(cardStates.reps, nextRow.reps)))
      .catch((revertErr: unknown) => console.error("gradeCard: state revert failed", revertErr));
    throw err;
  }
  if (reviewLogId === undefined) throw new Error("Review log insert returned no id");

  return {
    stale: false,
    reviewLogId,
    xpEarned,
    nextState: nextRow,
    previewLabels: previewLabels(previewSchedule(scheduler, nextRow, now), now),
    dueISO: nextRow.due.toISOString(),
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
      .set(stateColumns(prev))
      .where(eq(cardStates.cardId, input.cardId)),
    db.delete(reviewLogs).where(and(eq(reviewLogs.id, latest.id), eq(reviewLogs.cardId, input.cardId))),
    db
      .update(userStats)
      .set({ xp: sql`greatest(0, ${userStats.xp} - ${latest.xpEarned})` })
      .where(eq(userStats.id, 1)),
  ]);

  return { xpRemoved: latest.xpEarned };
}
