import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { Db } from "@/db";
import { cards, cardStates, lessons, modules, tracks, type NewCard } from "@/db/schema";
import { cardHashInput, seedFileSchema, type CardInput, type SeedFile } from "@/lib/cards/schema";
import type { PromptItem } from "@/lib/dedup";
import { planSeed, type ContentField, type ExistingCard, type PlanCard, type PlanOptions } from "@/lib/seed-plan";

export const SEED_DIR = join(process.cwd(), "content", "seed");

export type LoadedSeedFile = { file: string; data: SeedFile };
export type SeedFileError = { file: string; issues: string[] };

export function listSeedFiles(dir = SEED_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
}

export function loadSeedFiles(dir = SEED_DIR): { ok: LoadedSeedFile[]; errors: SeedFileError[] } {
  const ok: LoadedSeedFile[] = [];
  const errors: SeedFileError[] = [];
  for (const file of listSeedFiles(dir)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (err) {
      errors.push({ file, issues: [`invalid JSON: ${err instanceof Error ? err.message : String(err)}`] });
      continue;
    }
    const result = seedFileSchema.safeParse(raw);
    if (result.success) {
      ok.push({ file, data: result.data });
    } else {
      errors.push({ file, issues: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) });
    }
  }
  return { ok, errors };
}

export function printErrors(errors: SeedFileError[]): void {
  for (const e of errors) {
    console.error(`\n${e.file}`);
    for (const issue of e.issues) console.error(`  - ${issue}`);
  }
}

// ---------------------------------------------------------------------------
// Content lint (O10). Warnings only: they never fail validation or CI.

/** An MCQ whose correct choice is longer than this multiple of the median choice length is flagged. */
export const LONG_ANSWER_RATIO = 1.5;

export type ContentWarning = { file: string; index: number; prompt: string; message: string };

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Length cue: the correct choice is > LONG_ANSWER_RATIO x the median choice length. */
export function mcqLengthWarning(card: CardInput): string | null {
  if (card.type !== "mcq") return null;
  const lengths = card.choices.map((c) => c.length);
  const mid = median(lengths);
  const correct = lengths[card.answerIndex];
  if (mid === 0 || correct <= LONG_ANSWER_RATIO * mid) return null;
  return `correct choice is ${(correct / mid).toFixed(1)}x the median choice length (${correct} vs ${mid} chars)`;
}

export function lintSeedFile(file: string, data: SeedFile): ContentWarning[] {
  const warnings: ContentWarning[] = [];
  data.cards.forEach((card, index) => {
    const message = mcqLengthWarning(card);
    if (message) warnings.push({ file, index, prompt: card.prompt, message });
  });
  return warnings;
}

/** Count of MCQs per answer position (A-D); a skewed histogram is a position cue. */
export function answerIndexHistogram(cardsIn: CardInput[]): [number, number, number, number] {
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  for (const card of cardsIn) if (card.type === "mcq") counts[card.answerIndex]++;
  return counts;
}

export function formatHistogram(counts: readonly number[]): string {
  return counts.map((n, i) => `${"ABCD"[i]}:${n}`).join(" ");
}

// ---------------------------------------------------------------------------
// Shared DB write path for `pnpm seed` and `pnpm load` (M2). The store interface keeps the
// plan/apply logic testable against an in-memory stub (tests/pipeline.mock.test.ts); the
// decisions themselves live in the pure planner (src/lib/seed-plan.ts).

export type LessonHierarchy = Pick<SeedFile, "track" | "module" | "lesson">;

export type CardUpdate = { id: number; row: NewCard };

export interface ContentStore {
  /** Upserts track -> module -> lesson and returns the lesson id. */
  upsertLesson(h: LessonHierarchy): Promise<number>;
  /** Every card already in the lesson (any status), with the columns the planner compares. */
  lessonCards(lessonId: number): Promise<ExistingCard[]>;
  /** Inserts cards and an empty card_states row for each in ONE statement; returns the number inserted. */
  insertCards(rows: NewCard[]): Promise<number>;
  /** Rewrites content columns in place. Never touches card_states. */
  updateCards(updates: CardUpdate[]): Promise<number>;
  /** Sets status = 'retired' (card_states kept). */
  retireCards(ids: number[]): Promise<number>;
  /** Gives every card without a card_states row an empty (New) one; returns how many were created. */
  backfillCardStates(): Promise<number>;
  /** Existing prompts (dedup hash input) for a lesson, without creating it. */
  lessonPromptInputs(h: LessonHierarchy): Promise<PromptItem[]>;
}

export type ApplyOptions = PlanOptions & { dryRun?: boolean };

export type ApplyResult = {
  inserted: number;
  updated: number;
  /** Hash already in the lesson, content left as is (identical, or differing with updates disabled). */
  skipped: number;
  /** Differing content left alone because updates were disabled. */
  outdated: number;
  duplicates: number;
  missing: number;
  retired: number;
  total: number;
  updates: { prompt: string; changed: ContentField[] }[];
  missingPrompts: string[];
};

/** Back-compat name used by the M2 pipeline summary. */
export type InsertResult = ApplyResult;

/** NewCard with the planner's comparable columns filled in (toCardRow always sets them). */
export function toPlanRow(row: NewCard): NewCard & PlanCard {
  return { ...row, payload: row.payload ?? {}, tags: row.tags ?? [], difficulty: row.difficulty ?? 1 };
}

/**
 * Upserts the hierarchy, plans the lesson against the DB (src/lib/seed-plan.ts) and applies it:
 * inserts (cards + card_states atomically), content updates, optional retirements.
 */
export async function applyLessonCards(
  store: ContentStore,
  h: LessonHierarchy,
  buildRows: (lessonId: number) => NewCard[],
  opts: ApplyOptions = {},
): Promise<ApplyResult> {
  const lessonId = await store.upsertLesson(h);
  const existing = await store.lessonCards(lessonId);
  const rows = buildRows(lessonId).map(toPlanRow);
  const plan = planSeed(existing, rows, opts);

  let inserted = plan.insert.length;
  let updated = plan.update.length;
  let retired = plan.retire.length;
  if (!opts.dryRun) {
    inserted = plan.insert.length > 0 ? await store.insertCards(plan.insert) : 0;
    updated = plan.update.length > 0 ? await store.updateCards(plan.update.map(({ id, row }) => ({ id, row }))) : 0;
    retired = plan.retire.length > 0 ? await store.retireCards(plan.retire.map((r) => r.id)) : 0;
  }
  return {
    inserted,
    updated,
    skipped: plan.unchanged.length,
    outdated: plan.outdated.length,
    duplicates: plan.duplicates.length,
    missing: plan.missingFromFile.length,
    retired,
    total: rows.length,
    updates: plan.update.map((u) => ({ prompt: u.row.prompt, changed: u.changed })),
    missingPrompts: plan.missingFromFile.map((r) => r.prompt),
  };
}

/**
 * M2 `load`: same planner, insert-only. Generated cards never overwrite an existing card with
 * the same prompt_hash, never retire anything, and in-file duplicates are dropped, not fatal.
 */
export function insertLessonCards(
  store: ContentStore,
  h: LessonHierarchy,
  buildRows: (lessonId: number) => NewCard[],
): Promise<ApplyResult> {
  return applyLessonCards(store, h, buildRows, { update: false, retireMissing: false, allowDuplicates: true });
}

// ---------------------------------------------------------------------------
// SQL (exported so tests can render it without a database)

/**
 * One statement: `WITH ins AS (INSERT INTO cards ... RETURNING id) INSERT INTO card_states ...`.
 * Either both rows exist or neither does (O2, F7). The empty state is New, due now; every other
 * card_states column takes its default, which equals ts-fsrs `createEmptyCard` (see tests).
 */
export function insertCardsWithStatesSql(db: Db, rows: NewCard[]): SQL {
  // Embed the builder's bare SQL: interpolating the builder itself adds parentheses, and
  // `WITH ins AS ((INSERT ...))` is a syntax error.
  const insert: SQLWrapper = db.insert(cards).values(rows).returning({ id: cards.id });
  return sql`with ins as (${insert.getSQL()}) insert into ${cardStates} ("card_id", "due") select "id", now() from ins returning "card_id"`;
}

/** Repairs orphans: an empty card_states row for every card that has none. */
export const backfillCardStatesSql: SQL = sql`insert into ${cardStates} ("card_id", "due") select c."id", now() from ${cards} c left join ${cardStates} s on s."card_id" = c."id" where s."card_id" is null on conflict ("card_id") do nothing returning "card_id"`;

export async function backfillCardStates(db: Db): Promise<number> {
  const result = await db.execute(backfillCardStatesSql);
  return result.rows.length;
}

export function drizzleStore(db: Db): ContentStore {
  return {
    async upsertLesson(h) {
      const [track] = await db
        .insert(tracks)
        .values({ slug: h.track.slug, title: h.track.title, description: h.track.description, sortOrder: h.track.sortOrder })
        .onConflictDoUpdate({
          target: tracks.slug,
          set: { title: h.track.title, description: h.track.description, sortOrder: h.track.sortOrder },
        })
        .returning({ id: tracks.id });
      const [mod] = await db
        .insert(modules)
        .values({ trackId: track.id, slug: h.module.slug, title: h.module.title, sortOrder: h.module.sortOrder })
        .onConflictDoUpdate({
          target: [modules.trackId, modules.slug],
          set: { title: h.module.title, sortOrder: h.module.sortOrder },
        })
        .returning({ id: modules.id });
      const [lesson] = await db
        .insert(lessons)
        .values({ moduleId: mod.id, slug: h.lesson.slug, title: h.lesson.title, sortOrder: h.lesson.sortOrder })
        .onConflictDoUpdate({
          target: [lessons.moduleId, lessons.slug],
          set: { title: h.lesson.title, sortOrder: h.lesson.sortOrder },
        })
        .returning({ id: lessons.id });
      return lesson.id;
    },

    async lessonCards(lessonId) {
      return db
        .select({
          id: cards.id,
          promptHash: cards.promptHash,
          status: cards.status,
          reviewerModel: cards.reviewerModel,
          type: cards.type,
          prompt: cards.prompt,
          answer: cards.answer,
          explanation: cards.explanation,
          payload: cards.payload,
          tags: cards.tags,
          difficulty: cards.difficulty,
        })
        .from(cards)
        .where(eq(cards.lessonId, lessonId));
    },

    async insertCards(rows) {
      const result = await db.execute(insertCardsWithStatesSql(db, rows));
      return result.rows.length;
    },

    async updateCards(updates) {
      const now = new Date();
      const queries = updates.map(({ id, row }) =>
        db
          .update(cards)
          .set({
            type: row.type,
            prompt: row.prompt,
            answer: row.answer,
            explanation: row.explanation,
            payload: row.payload,
            tags: row.tags,
            difficulty: row.difficulty,
            updatedAt: now,
          })
          .where(eq(cards.id, id)),
      );
      const [first, ...rest] = queries;
      if (!first) return 0;
      await db.batch([first, ...rest]);
      return queries.length;
    },

    async retireCards(ids) {
      const rows = await db
        .update(cards)
        .set({ status: "retired", updatedAt: new Date() })
        .where(inArray(cards.id, ids))
        .returning({ id: cards.id });
      return rows.length;
    },

    backfillCardStates: () => backfillCardStates(db),

    async lessonPromptInputs(h) {
      const rows = await db
        .select({ id: cards.id, type: cards.type, prompt: cards.prompt, payload: cards.payload })
        .from(cards)
        .innerJoin(lessons, eq(cards.lessonId, lessons.id))
        .innerJoin(modules, eq(lessons.moduleId, modules.id))
        .innerJoin(tracks, eq(modules.trackId, tracks.id))
        .where(and(eq(tracks.slug, h.track.slug), eq(modules.slug, h.module.slug), eq(lessons.slug, h.lesson.slug)));
      return rows.map((r) => ({
        id: `db:${r.id}`,
        prompt: cardHashInput({ type: r.type, prompt: r.prompt, code: r.payload?.code }),
      }));
    },
  };
}

/** Seed-file prompts (dedup hash input) for one lesson; the DB-free stand-in for existing cards. */
export function seedPromptInputs(h: LessonHierarchy, dir = SEED_DIR): PromptItem[] {
  const { ok } = loadSeedFiles(dir);
  const match = ok.find(
    (f) => f.data.track.slug === h.track.slug && f.data.module.slug === h.module.slug && f.data.lesson.slug === h.lesson.slug,
  );
  if (!match) return [];
  return match.data.cards.map((c, i) => ({ id: `seed:${match.file}#${i}`, prompt: cardHashInput(c) }));
}
