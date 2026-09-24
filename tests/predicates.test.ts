import { neon } from "@neondatabase/serverless";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { cards, cardStates, lessons } from "@/db/schema";
import { activeCards, activeCardsOfLesson, activeCardsWithState, countActiveWithState } from "@/lib/queries/predicates";

const db = drizzle(neon("postgresql://user:pass@localhost/db"), { schema });
const render = (s: Parameters<PgDialect["sqlToQuery"]>[0]) => new PgDialect().sqlToQuery(s);

describe("active-card predicate (O14, F14)", () => {
  it("is status = 'active' only (flagged and retired excluded)", () => {
    expect(render(activeCards())).toMatchObject({ sql: '"cards"."status" = $1', params: ["active"] });
  });

  it("lesson join keeps the same status filter", () => {
    const q = render(activeCardsOfLesson());
    expect(q.sql).toBe('("cards"."lesson_id" = "lessons"."id" and "cards"."status" = $1)');
    expect(q.params).toEqual(["active"]);
  });

  it("activeCardsWithState inner-joins card_states, so orphans never count", () => {
    const q = activeCardsWithState(db, eq(cardStates.state, 0)).toSQL();
    expect(q.sql).toContain('from "cards" inner join "card_states" on "card_states"."card_id" = "cards"."id"');
    expect(q.sql).toContain('where ("cards"."status" = $1 and "card_states"."state" = $2)');
    expect(q.params).toEqual(["active", 0]);
  });

  it("per-lesson totals count state rows, not card ids", () => {
    const q = db
      .select({ total: countActiveWithState() })
      .from(lessons)
      .leftJoin(cards, activeCardsOfLesson())
      .leftJoin(cardStates, eq(cardStates.cardId, cards.id))
      .groupBy(lessons.id)
      .orderBy(asc(lessons.id))
      .toSQL();
    expect(q.sql).toContain('count("card_states"."card_id")');
    expect(q.sql).toContain('left join "cards" on ("cards"."lesson_id" = "lessons"."id" and "cards"."status" = $1)');
  });
});
