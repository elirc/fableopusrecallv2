import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { cardStates, type NewCard } from "@/db/schema";
import { toCardRow, type CardInput } from "@/lib/cards/schema";
import type { PromptItem } from "@/lib/dedup";
import { emptyStateRow } from "@/lib/fsrs";
import { DuplicateHashError, planSeed, stableJson, type ExistingCard } from "@/lib/seed-plan";
import {
  applyLessonCards,
  backfillCardStatesSql,
  insertCardsWithStatesSql,
  insertLessonCards,
  toPlanRow,
  type CardUpdate,
  type ContentStore,
  type LessonHierarchy,
} from "../scripts/lib/content";

const LESSON = 7;

const basic = (prompt: string, answer = "an answer"): CardInput => ({
  type: "basic",
  prompt,
  answer,
  explanation: "why",
  tags: ["http"],
  difficulty: 1,
  generatorModel: "human-seed",
});

const mcq: CardInput = {
  type: "mcq",
  prompt: "Which status means Not Found?",
  choices: ["200", "301", "404", "500"],
  answerIndex: 2,
  explanation: "404 is Not Found.",
  tags: [],
  difficulty: 2,
  generatorModel: "human-seed",
};

const row = (card: CardInput) => toPlanRow(toCardRow(card, LESSON));

/** What the DB would hold after seeding `card` (jsonb reorders keys, so reverse them). */
function existing(card: CardInput, id: number, extra: Partial<ExistingCard> = {}): ExistingCard {
  const r = row(card);
  const payload = Object.fromEntries(Object.entries(r.payload).reverse());
  return {
    id,
    promptHash: r.promptHash,
    type: r.type,
    prompt: r.prompt,
    answer: r.answer,
    explanation: r.explanation,
    payload,
    tags: r.tags,
    difficulty: r.difficulty,
    status: "active",
    reviewerModel: null,
    ...extra,
  };
}

const file = [basic("What does 201 mean?", "Created"), basic("What does 204 mean?", "No Content"), mcq];
const db = () => file.map((c, i) => existing(c, i + 1));

describe("planSeed", () => {
  it("unchanged file -> everything skipped", () => {
    const plan = planSeed(db(), file.map(row));
    expect(plan.insert).toHaveLength(0);
    expect(plan.update).toHaveLength(0);
    expect(plan.unchanged).toHaveLength(3);
    expect(plan.missingFromFile).toHaveLength(0);
    expect(plan.retire).toHaveLength(0);
  });

  it("changed answer -> update of that card only", () => {
    const edited = [basic("What does 201 mean?", "Created (a new resource)"), file[1], file[2]];
    const plan = planSeed(db(), edited.map(row));
    expect(plan.insert).toHaveLength(0);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0]).toMatchObject({ id: 1, changed: ["answer"] });
    expect(plan.update[0].row.answer).toBe("Created (a new resource)");
    expect(plan.unchanged).toHaveLength(2);
    expect(plan.missingFromFile).toHaveLength(0);
  });

  it("changed MCQ answer index, explanation, tags or difficulty -> update", () => {
    const edited: CardInput = { ...mcq, answerIndex: 3, explanation: "fixed", tags: ["status"], difficulty: 3 } as CardInput;
    const plan = planSeed(db(), [file[0], file[1], edited].map(row));
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].changed).toEqual(["answer", "explanation", "payload", "tags", "difficulty"]);
  });

  it("changed prompt -> insert the new card and report the old one missing", () => {
    const edited = [basic("What does HTTP 201 signal?", "Created"), file[1], file[2]];
    const plan = planSeed(db(), edited.map(row));
    expect(plan.insert.map((r) => r.prompt)).toEqual(["What does HTTP 201 signal?"]);
    expect(plan.missingFromFile.map((r) => r.id)).toEqual([1]);
    expect(plan.retire).toHaveLength(0);
  });

  it("duplicate hash within one file -> error", () => {
    const dup = [...file, basic("what does 201 mean", "Created again")];
    expect(() => planSeed([], dup.map(row))).toThrow(DuplicateHashError);
    expect(() => planSeed(db(), dup.map(row))).toThrow(/collides with "What does 201 mean\?"/);
  });

  it("allowDuplicates keeps the first and reports the rest", () => {
    const dup = [...file, basic("what does 201 mean", "Created again")];
    const plan = planSeed([], dup.map(row), { allowDuplicates: true });
    expect(plan.insert).toHaveLength(3);
    expect(plan.duplicates.map((r) => r.answer)).toEqual(["Created again"]);
  });

  it("--retire-missing marks missing seed cards; retired and pipeline cards are left alone", () => {
    const rows = [
      ...db(),
      existing(basic("Gone from the file"), 10),
      existing(basic("Already retired"), 11, { status: "retired" }),
      existing(basic("Loaded by the M2 pipeline"), 12, { reviewerModel: "mock-fable" }),
      existing(basic("Flagged and gone"), 13, { status: "flagged" }),
    ];
    const report = planSeed(rows, file.map(row));
    expect(report.missingFromFile.map((r) => r.id)).toEqual([10, 13]);
    expect(report.retire).toHaveLength(0);
    const retire = planSeed(rows, file.map(row), { retireMissing: true });
    expect(retire.retire.map((r) => r.id)).toEqual([10, 13]);
  });

  it("--no-update disables updates and reports them as outdated", () => {
    const edited = [basic("What does 201 mean?", "Created!"), file[1], file[2]];
    const plan = planSeed(db(), edited.map(row), { update: false });
    expect(plan.update).toHaveLength(0);
    expect(plan.unchanged).toHaveLength(3);
    expect(plan.outdated.map((u) => [u.id, u.changed])).toEqual([[1, ["answer"]]]);
  });

  it("stableJson ignores key order and undefined values", () => {
    expect(stableJson({ b: 1, a: [{ d: 2, c: undefined }] })).toBe(stableJson({ a: [{ d: 2 }], b: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
  });
});

/** In-memory store with separate cards and card_states tables, so tests can watch both. */
class MemoryStore implements ContentStore {
  cards: (ExistingCard & { lessonId: number })[] = [];
  states = new Map<number, { reps: number }>();
  private nextId = 1;
  async upsertLesson(_h: LessonHierarchy) {
    return LESSON;
  }
  async lessonCards(lessonId: number) {
    return this.cards.filter((c) => c.lessonId === lessonId).map((c) => ({ ...c }));
  }
  async insertCards(rows: NewCard[]) {
    for (const r of rows) {
      const id = this.nextId++;
      const p = toPlanRow(r);
      this.cards.push({ ...p, id, lessonId: r.lessonId, status: "active", reviewerModel: r.reviewerModel ?? null });
      this.states.set(id, { reps: 0 });
    }
    return rows.length;
  }
  async updateCards(updates: CardUpdate[]) {
    for (const { id, row: r } of updates) {
      const card = this.cards.find((c) => c.id === id)!;
      Object.assign(card, { answer: r.answer, explanation: r.explanation, payload: r.payload, tags: r.tags, difficulty: r.difficulty });
    }
    return updates.length;
  }
  async retireCards(ids: number[]) {
    for (const c of this.cards) if (ids.includes(c.id)) c.status = "retired";
    return ids.length;
  }
  async backfillCardStates() {
    let n = 0;
    for (const c of this.cards) {
      if (!this.states.has(c.id)) {
        this.states.set(c.id, { reps: 0 });
        n++;
      }
    }
    return n;
  }
  async lessonPromptInputs(): Promise<PromptItem[]> {
    return [];
  }
}

const h = {} as LessonHierarchy;
const build = (cardsIn: CardInput[]) => (lessonId: number) => cardsIn.map((c) => toCardRow(c, lessonId));

describe("applyLessonCards", () => {
  it("seeds, then updates content in place without touching card_states", async () => {
    const store = new MemoryStore();
    expect(await applyLessonCards(store, h, build(file))).toMatchObject({ inserted: 3, updated: 0, skipped: 0 });
    store.states.set(1, { reps: 5 }); // learner progress on card 1
    const again = await applyLessonCards(store, h, build(file));
    expect(again).toMatchObject({ inserted: 0, updated: 0, skipped: 3, missing: 0 });

    const edited = [basic("What does 201 mean?", "Created (fixed)"), file[1], file[2]];
    const result = await applyLessonCards(store, h, build(edited));
    expect(result).toMatchObject({ inserted: 0, updated: 1, skipped: 2 });
    expect(result.updates).toEqual([{ prompt: "What does 201 mean?", changed: ["answer"] }]);
    expect(store.cards.find((c) => c.id === 1)?.answer).toBe("Created (fixed)");
    expect(store.states.get(1)).toEqual({ reps: 5 });
    expect(store.cards).toHaveLength(3);
  });

  it("retires missing cards only with retireMissing, keeping their state", async () => {
    const store = new MemoryStore();
    await applyLessonCards(store, h, build(file));
    const reworded = [basic("What does HTTP 201 signal?", "Created"), file[1], file[2]];
    const report = await applyLessonCards(store, h, build(reworded));
    expect(report).toMatchObject({ inserted: 1, missing: 1, retired: 0, missingPrompts: ["What does 201 mean?"] });
    expect(store.cards.find((c) => c.id === 1)?.status).toBe("active");
    const retire = await applyLessonCards(store, h, build(reworded), { retireMissing: true });
    expect(retire).toMatchObject({ inserted: 0, missing: 1, retired: 1 });
    expect(store.cards.find((c) => c.id === 1)?.status).toBe("retired");
    expect(store.states.has(1)).toBe(true);
    // once retired it is no longer reported
    expect(await applyLessonCards(store, h, build(reworded))).toMatchObject({ missing: 0 });
  });

  it("dryRun writes nothing", async () => {
    const store = new MemoryStore();
    expect(await applyLessonCards(store, h, build(file), { dryRun: true })).toMatchObject({ inserted: 3 });
    expect(store.cards).toHaveLength(0);
  });

  it("load mode (insertLessonCards) never updates, never retires, tolerates duplicates", async () => {
    const store = new MemoryStore();
    await applyLessonCards(store, h, build(file));
    const generated = [basic("What does 201 mean?", "overwritten?"), basic("brand new"), basic("Brand new!")];
    const result = await insertLessonCards(store, h, build(generated));
    expect(result).toMatchObject({ inserted: 1, updated: 0, skipped: 1, outdated: 1, duplicates: 1, retired: 0 });
    expect(store.cards.find((c) => c.id === 1)?.answer).toBe("Created");
    expect(store.cards.every((c) => c.status === "active")).toBe(true);
  });

  it("backfill repairs cards left without card_states", async () => {
    const store = new MemoryStore();
    await applyLessonCards(store, h, build(file));
    store.states.delete(2); // a pre-fix partial insert
    expect(await applyLessonCards(store, h, build(file))).toMatchObject({ inserted: 0, skipped: 3 });
    expect(await store.backfillCardStates()).toBe(1);
    expect(store.states.size).toBe(3);
  });
});

describe("seed SQL", () => {
  const fakeDb = drizzle(neon("postgresql://user:pass@localhost/db"), { schema });
  const dialect = new PgDialect();

  it("inserts cards and card_states in one statement", () => {
    const q = dialect.sqlToQuery(insertCardsWithStatesSql(fakeDb, [toCardRow(file[0], LESSON), toCardRow(mcq, LESSON)]));
    expect(q.sql).toMatch(/^with ins as \(insert into "cards" \(.*\) values \(.*\), \(.*\) returning "id"\) insert into "card_states" \("card_id", "due"\) select "id", now\(\) from ins returning "card_id"$/);
    expect(q.params).toContain("What does 201 mean?");
    expect(q.sql.split(";")).toHaveLength(1);
  });

  it("backfill inserts a state for every card without one", () => {
    const q = dialect.sqlToQuery(backfillCardStatesSql);
    expect(q.sql).toBe(
      'insert into "card_states" ("card_id", "due") select c."id", now() from "cards" c left join "card_states" s on s."card_id" = c."id" where s."card_id" is null on conflict ("card_id") do nothing returning "card_id"',
    );
  });

  it("column defaults equal the ts-fsrs empty card, so (card_id, due) is a complete New state", () => {
    const now = new Date("2026-09-23T00:00:00Z");
    const empty = emptyStateRow(1, now);
    expect(empty.due).toEqual(now);
    const defaults = {
      stability: cardStates.stability.default,
      difficulty: cardStates.difficulty.default,
      elapsedDays: cardStates.elapsedDays.default,
      scheduledDays: cardStates.scheduledDays.default,
      reps: cardStates.reps.default,
      lapses: cardStates.lapses.default,
      state: cardStates.state.default,
    };
    const { cardId: _id, due: _due, lastReview, ...rest } = empty;
    expect(rest).toEqual(defaults);
    expect(lastReview).toBeNull();
    expect(cardStates.lastReview.notNull).toBe(false);
  });
});
