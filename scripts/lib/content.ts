import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { cards, cardStates, lessons, modules, tracks, type NewCard } from "@/db/schema";
import { cardHashInput, seedFileSchema, type SeedFile } from "@/lib/cards/schema";
import type { PromptItem } from "@/lib/dedup";
import { emptyStateRow } from "@/lib/fsrs";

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
// Shared DB write path for `pnpm seed` and `pnpm load` (M2). A small store interface keeps
// the upsert/skip logic testable against an in-memory stub (tests/pipeline.mock.test.ts).

export type LessonHierarchy = Pick<SeedFile, "track" | "module" | "lesson">;

export interface ContentStore {
  /** Upserts track -> module -> lesson and returns the lesson id. */
  upsertLesson(h: LessonHierarchy): Promise<number>;
  /** prompt_hash of every card already in the lesson. */
  lessonHashes(lessonId: number): Promise<Set<string>>;
  /** Inserts cards and an empty card_states row for each; returns the number inserted. */
  insertCards(rows: NewCard[]): Promise<number>;
  /** Existing prompts (dedup hash input) for a lesson, without creating it. */
  lessonPromptInputs(h: LessonHierarchy): Promise<PromptItem[]>;
}

export type InsertResult = { inserted: number; skipped: number; total: number };

/** Upserts the hierarchy, then inserts rows whose prompt_hash is new to the lesson. */
export async function insertLessonCards(
  store: ContentStore,
  h: LessonHierarchy,
  buildRows: (lessonId: number) => NewCard[],
): Promise<InsertResult> {
  const lessonId = await store.upsertLesson(h);
  const seen = await store.lessonHashes(lessonId);
  const candidates = buildRows(lessonId);
  const rows: NewCard[] = [];
  for (const row of candidates) {
    if (seen.has(row.promptHash)) continue;
    seen.add(row.promptHash);
    rows.push(row);
  }
  const inserted = rows.length > 0 ? await store.insertCards(rows) : 0;
  return { inserted, skipped: candidates.length - rows.length, total: candidates.length };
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

    async lessonHashes(lessonId) {
      const existing = await db.select({ hash: cards.promptHash }).from(cards).where(eq(cards.lessonId, lessonId));
      return new Set(existing.map((r) => r.hash));
    },

    async insertCards(rows) {
      const inserted = await db.insert(cards).values(rows).returning({ id: cards.id });
      const now = new Date();
      await db.insert(cardStates).values(inserted.map((r) => emptyStateRow(r.id, now)));
      return inserted.length;
    },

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
