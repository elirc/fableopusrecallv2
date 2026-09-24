import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "@/db";
import { cardFlags, cardStates, cards, lessons, reviewLogs } from "@/db/schema";
import {
  AGAIN_RATE_THRESHOLD,
  AGAIN_RATING,
  LOW_STABILITY_DAYS,
  MIN_REPS_FOR_STABILITY,
  MIN_REVIEWS_FOR_AGAIN_RATE,
  REVIEW_STATE,
  candidateReasons,
  finalizeCandidates,
  rowToCard,
  type ApplyPlan,
  type Candidate,
  type CardStats,
  type SnapshotCard,
} from "@/lib/curation";

// DB side of `pnpm curate` (docs/PLAN-M2-M4.md §M3). Thresholds come from src/lib/curation.ts
// so the SQL and the pure re-check agree. Retired cards are never selected.

const notRetired = () => ne(cards.status, "retired");

/** Ids of cards matching any of the three selection rules (a) flags, (b) Again rate, (c) low stability. */
export async function selectCandidateIds(db: Db): Promise<number[]> {
  const again = sql<number>`count(*) filter (where ${reviewLogs.rating} = ${AGAIN_RATING})`;
  const [flagged, failing, unstable] = await db.batch([
    db
      .selectDistinct({ id: cardFlags.cardId })
      .from(cardFlags)
      .innerJoin(cards, eq(cards.id, cardFlags.cardId))
      .where(and(isNull(cardFlags.resolvedAt), notRetired())),
    db
      .select({ id: reviewLogs.cardId })
      .from(reviewLogs)
      .innerJoin(cards, eq(cards.id, reviewLogs.cardId))
      .where(notRetired())
      .groupBy(reviewLogs.cardId)
      .having(
        and(
          gte(sql`count(*)`, MIN_REVIEWS_FOR_AGAIN_RATE),
          gte(sql`${again}::float8 / count(*)`, AGAIN_RATE_THRESHOLD),
        ),
      ),
    db
      .select({ id: cardStates.cardId })
      .from(cardStates)
      .innerJoin(cards, eq(cards.id, cardStates.cardId))
      .where(
        and(
          notRetired(),
          eq(cardStates.state, REVIEW_STATE),
          lt(cardStates.stability, LOW_STABILITY_DAYS),
          gte(cardStates.reps, MIN_REPS_FOR_STABILITY),
        ),
      ),
  ]);
  return [...new Set([...flagged, ...failing, ...unstable].map((r) => r.id))];
}

/** Loads full candidates (card, lesson, open flags, stats, siblings) for the given ids. */
export async function loadCandidates(db: Db, ids: number[], limit?: number): Promise<Candidate[]> {
  if (ids.length === 0) return [];
  const [cardRows, flagRows, logRows] = await db.batch([
    db
      .select({ card: cards, lessonTitle: lessons.title, state: cardStates })
      .from(cards)
      .innerJoin(lessons, eq(lessons.id, cards.lessonId))
      .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
      .where(inArray(cards.id, ids)),
    db
      .select()
      .from(cardFlags)
      .where(and(inArray(cardFlags.cardId, ids), isNull(cardFlags.resolvedAt)))
      .orderBy(asc(cardFlags.createdAt)),
    db
      .select({
        cardId: reviewLogs.cardId,
        reviews: sql<number>`count(*)`.mapWith(Number),
        again: sql<number>`count(*) filter (where ${reviewLogs.rating} = ${AGAIN_RATING})`.mapWith(Number),
      })
      .from(reviewLogs)
      .where(inArray(reviewLogs.cardId, ids))
      .groupBy(reviewLogs.cardId),
  ]);

  const lessonIds = [...new Set(cardRows.map((r) => r.card.lessonId))];
  const siblingRows =
    lessonIds.length === 0
      ? []
      : await db
          .select({ id: cards.id, lessonId: cards.lessonId, type: cards.type, prompt: cards.prompt })
          .from(cards)
          .where(and(inArray(cards.lessonId, lessonIds), notRetired()))
          .orderBy(asc(cards.id));

  const logsById = new Map(logRows.map((r) => [r.cardId, r]));
  const candidates: Candidate[] = cardRows.map(({ card, lessonTitle, state }) => {
    const log = logsById.get(card.id);
    const stats: CardStats = {
      reviews: log?.reviews ?? 0,
      again: log?.again ?? 0,
      state: state?.state ?? null,
      reps: state?.reps ?? 0,
      lapses: state?.lapses ?? 0,
      stability: state?.stability ?? 0,
    };
    const flags = flagRows
      .filter((f) => f.cardId === card.id)
      .map((f) => ({ id: f.id, reason: f.reason, note: f.note, createdAt: f.createdAt.toISOString() }));
    return {
      cardId: card.id,
      lessonId: card.lessonId,
      lessonTitle,
      status: card.status,
      card: rowToCard(card),
      flags,
      stats,
      reasons: candidateReasons(flags.length, stats),
      siblings: siblingRows
        .filter((s) => s.lessonId === card.lessonId && s.id !== card.id)
        .map((s) => ({ id: s.id, type: s.type, prompt: s.prompt })),
    };
  });
  return finalizeCandidates(candidates, limit);
}

export async function selectCurationCandidates(db: Db, limit?: number): Promise<Candidate[]> {
  return loadCandidates(db, await selectCandidateIds(db), limit);
}

/** Every card (any status) in the given lessons plus the given ids: what `planApply` checks against. */
export async function loadApplySnapshot(db: Db, lessonIds: number[], cardIds: number[]): Promise<SnapshotCard[]> {
  if (lessonIds.length === 0 && cardIds.length === 0) return [];
  const conditions = [
    lessonIds.length > 0 ? inArray(cards.lessonId, lessonIds) : undefined,
    cardIds.length > 0 ? inArray(cards.id, cardIds) : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select({ id: cards.id, lessonId: cards.lessonId, promptHash: cards.promptHash, status: cards.status })
    .from(cards)
    .where(or(...conditions));
}

/**
 * Applies a plan in one `db.batch` (one Neon transaction). Fixes rewrite content columns and
 * prompt_hash only (card_states is untouched, so learning progress survives); fixed or kept
 * cards that were pulled by a "wrong" flag go back to active; merge/retire set status retired;
 * open flags on every touched card are resolved.
 */
export async function applyCurationPlan(db: Db, plan: ApplyPlan, now = new Date()): Promise<number> {
  const queries: BatchItem<"pg">[] = plan.ops.map((op): BatchItem<"pg"> => {
    switch (op.kind) {
      case "fix":
        return db
          .update(cards)
          .set({
            ...op.columns,
            status: sql`case when ${cards.status} = 'flagged' then 'active'::card_status else ${cards.status} end`,
            updatedAt: now,
          })
          .where(and(eq(cards.id, op.cardId), notRetired()));
      case "retire":
        return db.update(cards).set({ status: "retired", updatedAt: now }).where(eq(cards.id, op.cardId));
      case "keep":
        return db
          .update(cards)
          .set({ status: "active", updatedAt: now })
          .where(and(eq(cards.id, op.cardId), eq(cards.status, "flagged")));
    }
  });
  if (plan.resolveFlagsFor.length > 0) {
    queries.push(
      db
        .update(cardFlags)
        .set({ resolvedAt: now })
        .where(and(inArray(cardFlags.cardId, plan.resolveFlagsFor), isNull(cardFlags.resolvedAt))),
    );
  }
  const [first, ...rest] = queries;
  if (!first) return 0;
  await db.batch([first, ...rest]);
  return plan.ops.length;
}
