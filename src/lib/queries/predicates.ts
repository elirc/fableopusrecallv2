import { and, count, eq, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db";
import { cards, cardStates, lessons } from "@/db/schema";

// The one definition of a studyable card (O14, F14): status = 'active' AND it has a
// card_states row. Flagged and retired cards, and orphans without state, are excluded
// everywhere a count or a queue is built, so every page agrees with the review session.

/** `cards.status = 'active'`. */
export function activeCards(): SQL {
  return eq(cards.status, "active");
}

/** Join condition for `lessons LEFT JOIN cards`: the lesson's active cards only. */
export function activeCardsOfLesson(): SQL {
  return and(eq(cards.lessonId, lessons.id), activeCards()) as SQL;
}

/** Join condition for `cards INNER JOIN card_states`. */
export function withState(): SQL {
  return eq(cardStates.cardId, cards.id);
}

/**
 * `SELECT card, state FROM cards INNER JOIN card_states ... WHERE active [AND extra]`.
 * The inner join drops cards without a state row (they cannot be scheduled).
 */
export function activeCardsWithState(db: Db, extra?: SQL) {
  return db
    .select({ card: cards, state: cardStates })
    .from(cards)
    .innerJoin(cardStates, withState())
    .where(extra ? and(activeCards(), extra) : activeCards());
}

/** `count(*)` over `activeCardsWithState`, optionally narrowed by `extra`. */
export async function countActiveCardsWithState(db: Db, extra?: SQL): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(cards)
    .innerJoin(cardStates, withState())
    .where(extra ? and(activeCards(), extra) : activeCards());
  return row?.n ?? 0;
}

/**
 * Per-group total for `... LEFT JOIN cards ON activeCardsOfLesson() LEFT JOIN card_states ON ...`:
 * counts card_states rows, so an active card without state (an orphan) is not counted, while
 * the left joins keep empty tracks/lessons in the result with a total of 0.
 */
export function countActiveWithState(): SQL<number> {
  return sql<number>`count(${cardStates.cardId})`.mapWith(Number);
}
