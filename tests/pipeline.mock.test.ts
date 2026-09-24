import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { NewCard } from "@/db/schema";
import { cardHashInput } from "@/lib/cards/schema";
import type { PromptItem } from "@/lib/dedup";
import { mockProvider } from "@/lib/llm/providers";
import type { ExistingCard } from "@/lib/seed-plan";
import { toPlanRow, type ContentStore, type LessonHierarchy } from "../scripts/lib/content";
import {
  artefactPaths,
  formatSummary,
  loadSpec,
  runDedup,
  runGenerate,
  runLessonPipeline,
  runLoad,
  runReview,
  selectLessons,
  type CandidatesFile,
  type RawFile,
  type RejectedFile,
  type ReviewedFile,
  type StageContext,
} from "../scripts/lib/pipeline";

/** In-memory stand-in for the Drizzle store: same interface, no Postgres. */
class MemoryStore implements ContentStore {
  lessons = new Map<string, number>();
  cards: NewCard[] = [];
  states = 0;
  constructor(private readonly preexisting: { lessonKey: string; prompt: string }[] = []) {}

  private key(h: LessonHierarchy) {
    return `${h.track.slug}/${h.module.slug}/${h.lesson.slug}`;
  }
  async upsertLesson(h: LessonHierarchy) {
    const k = this.key(h);
    if (!this.lessons.has(k)) this.lessons.set(k, this.lessons.size + 1);
    return this.lessons.get(k)!;
  }
  async lessonCards(lessonId: number): Promise<ExistingCard[]> {
    return this.cards
      .map((c, i) => ({ ...toPlanRow(c), id: i + 1, status: "active" as const, reviewerModel: c.reviewerModel ?? null }))
      .filter((c) => c.lessonId === lessonId);
  }
  async insertCards(rows: NewCard[]) {
    this.cards.push(...rows);
    this.states += rows.length;
    return rows.length;
  }
  async updateCards(): Promise<number> {
    throw new Error("load must never update existing cards");
  }
  async retireCards(): Promise<number> {
    throw new Error("load must never retire cards");
  }
  async backfillCardStates() {
    return 0;
  }
  async lessonPromptInputs(h: LessonHierarchy): Promise<PromptItem[]> {
    const k = this.key(h);
    return this.preexisting.filter((p) => p.lessonKey === k).map((p, i) => ({ id: `db:${i}`, prompt: p.prompt }));
  }
}

const spec = loadSpec(join(process.cwd(), "content", "specs", "web-http-apis.json"));
const [lessonSpec] = selectLessons(spec, "status-codes");
const lessonKey = "web-http-apis/http-fundamentals/status-codes";
const roots: string[] = [];

function context(store: ContentStore | null): StageContext {
  const root = mkdtempSync(join(tmpdir(), "recall-pipeline-"));
  roots.push(root);
  return { root, mock: true, log: () => {}, store, now: () => new Date("2026-09-23T12:00:00Z") };
}

const read = <T,>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;

afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

describe("pipeline (mock provider, in-memory store)", () => {
  it("runs generate -> dedup -> review -> load stage by stage", async () => {
    const store = new MemoryStore([{ lessonKey, prompt: "A DB-only prompt about status codes nobody else wrote" }]);
    const ctx = context(store);
    const paths = artefactPaths(ctx.root, "status-codes");

    // generate: one raw file per model, each a full independent set with a meta block
    await runGenerate(ctx, spec, lessonSpec, ["opus", "gemini"], mockProvider);
    const opusRaw = read<RawFile>(paths.raw("opus"));
    const geminiRaw = read<RawFile>(paths.raw("gemini"));
    expect(opusRaw.cards).toHaveLength(15);
    expect(geminiRaw.cards).toHaveLength(15);
    expect(opusRaw.meta).toMatchObject({ stage: "generate", modelKey: "opus", model: "mock-opus", ok: true, mock: true });
    expect(opusRaw.meta.spec.lesson.lesson.slug).toBe("status-codes");
    expect(opusRaw.meta.requested.types).toEqual({ basic: 8, mcq: 4, cloze: 3 });
    expect(opusRaw.cards.filter((c) => c.type === "mcq")).toHaveLength(4);
    // avoid-list = DB prompts + the 14 seed prompts for this lesson
    expect(opusRaw.meta.avoidCount).toBe(15);

    // dedup: gemini's exact + near copies of opus and its repeat of an existing prompt are dropped
    const candidates = await runDedup(ctx, "status-codes", ["opus", "gemini"]);
    expect(read<CandidatesFile>(paths.candidates).candidates).toHaveLength(candidates.candidates.length);
    expect(candidates.stats.opus).toMatchObject({ generated: 15, dropped: 0 });
    expect(candidates.stats.gemini).toMatchObject({ generated: 15, dropped: 3 });
    expect(candidates.candidates).toHaveLength(27);
    const reasons = candidates.dropped.map((d) => [d.id, d.reason, d.against]);
    expect(reasons).toContainEqual(["gemini-0", "exact duplicate of candidate", "opus-0"]);
    expect(reasons).toContainEqual(["gemini-1", "near duplicate of candidate", "opus-1"]);
    expect(reasons.find((r) => r[0] === "gemini-2")?.[1]).toBe("exact duplicate of existing");

    // review: batches of 10, fixed score pattern
    const { reviewed, rejected } = await runReview(ctx, "status-codes", "fable", mockProvider);
    expect(reviewed.meta.batches.map((b) => b.size)).toEqual([10, 10, 7]);
    expect(reviewed.meta.batches.every((b) => b.reviewerModel === "mock-fable")).toBe(true);
    const all = [...reviewed.cards, ...rejected.cards];
    expect(all).toHaveLength(27);
    expect(reviewed.unreviewed).toHaveLength(0);
    expect(rejected.cards.every((e) => e.score <= 2)).toBe(true);
    expect(reviewed.cards.every((e) => e.score >= 3)).toBe(true);
    const rewritten = reviewed.cards.filter((e) => e.rewriteApplied);
    expect(rewritten.length).toBeGreaterThan(0);
    expect(rewritten.every((e) => e.card.prompt.endsWith("(be precise)") && e.original)).toBe(true);
    const fellBack = reviewed.cards.filter((e) => e.rewriteError);
    expect(fellBack.length).toBeGreaterThan(0);
    expect(fellBack.every((e) => !e.rewriteApplied && !e.original)).toBe(true);
    expect(read<ReviewedFile>(paths.reviewed).cards).toHaveLength(reviewed.cards.length);
    expect(read<RejectedFile>(paths.rejected).cards).toHaveLength(rejected.cards.length);

    // load (dry run) touches nothing
    const dry = await runLoad(ctx, "status-codes", true);
    expect(store.cards).toHaveLength(0);
    expect(dry.toInsert).toBe(reviewed.cards.length);
    expect(formatSummary(dry)).toContain("dry run");

    // load for real: provenance, score and needs-polish tag reach the rows
    const summary = await runLoad(ctx, "status-codes", false);
    expect(summary.insert).toMatchObject({ inserted: reviewed.cards.length, updated: 0, skipped: 0, retired: 0, total: reviewed.cards.length });
    expect(store.states).toBe(reviewed.cards.length);
    const byModel = Object.fromEntries(summary.rows.map((r) => [r.modelKey, r]));
    expect(byModel.opus).toMatchObject({ generated: 15, deduped: 0 });
    expect(byModel.gemini).toMatchObject({ generated: 15, deduped: 3 });
    const polish = store.cards.filter((c) => c.tags?.includes("needs-polish"));
    expect(polish.length).toBe(summary.rows.reduce((n, r) => n + r.polish, 0));
    expect(polish.every((c) => c.reviewScore === 3)).toBe(true);
    expect(store.cards.every((c) => c.reviewerModel === "mock-fable")).toBe(true);
    expect(new Set(store.cards.map((c) => c.generatorModel))).toEqual(new Set(["mock-opus", "mock-gemini"]));
    expect(store.cards.every((c) => (c.reviewScore ?? 0) >= 3)).toBe(true);

    // loading again skips everything on prompt_hash collision
    const again = await runLoad(ctx, "status-codes", false);
    expect(again.insert).toMatchObject({ inserted: 0, skipped: reviewed.cards.length });
  });

  it("second generate run avoids cards accepted by the first", async () => {
    const ctx = context(null);
    const first = await runLessonPipeline(ctx, spec, lessonSpec, {
      models: ["opus"],
      reviewer: "opus",
      provider: mockProvider,
      dryRun: true,
    });
    expect(first.rows.map((r) => r.modelKey)).toEqual(["opus"]);
    const reviewed = read<ReviewedFile>(artefactPaths(ctx.root, "status-codes").reviewed);
    expect(reviewed.meta.batches[0].reviewerModel).toBe("mock-opus-reviewer");
    const [raw] = await runGenerate(ctx, spec, lessonSpec, ["opus"], mockProvider);
    expect(raw.meta.avoidCount).toBe(14 + reviewed.cards.length);
    expect(reviewed.cards.every((e) => cardHashInput(e.card).length > 0)).toBe(true);
  });

  it("dry-run without a database needs no store; real load without one fails clearly", async () => {
    const ctx = context(null);
    await runLessonPipeline(ctx, spec, lessonSpec, { models: ["opus", "gemini"], reviewer: "fable", provider: mockProvider, dryRun: true });
    expect(existsSync(artefactPaths(ctx.root, "status-codes").reviewed)).toBe(true);
    await expect(runLoad(ctx, "status-codes", false)).rejects.toThrow(/DATABASE_URL/);
  });
});
