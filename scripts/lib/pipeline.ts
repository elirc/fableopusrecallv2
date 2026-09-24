import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NewCard } from "@/db/schema";
import { cardHashInput, cardSchema, toCardRow } from "@/lib/cards/schema";
import { dedupeAgainst, type PromptItem } from "@/lib/dedup";
import { difficultyCounts, typeCounts } from "@/lib/llm/prompts";
import {
  MODEL_KEYS,
  type LlmProvider,
  type Logger,
  type ModelKey,
  type ReviewerKey,
} from "@/lib/llm/providers";
import {
  generationSpecSchema,
  type GeneratedCard,
  type GenerationSpec,
  type LessonSpec,
  type ReviewVerdict,
} from "@/lib/llm/schemas";
import { applyVerdict } from "@/lib/llm/verdict";
import { insertLessonCards, seedPromptInputs, type ContentStore, type InsertResult, type LessonHierarchy } from "./content";

// M2 pipeline stages (docs/PLAN-M2-M4.md §M2). Each stage reads the previous stage's
// artefact from content/generated/<lesson-slug>/ and writes its own, so stages can be
// re-run independently. CLIs in scripts/*.ts are thin wrappers around these functions.

export const GENERATED_DIR = join(process.cwd(), "content", "generated");
/** Mock runs write here instead; the folder is gitignored so fake cards never get committed. */
export const MOCK_GENERATED_DIR = join(GENERATED_DIR, "_mock");
export const REVIEW_BATCH_SIZE = 10;

export function artefactRoot(mock: boolean): string {
  return mock ? MOCK_GENERATED_DIR : GENERATED_DIR;
}

export type StageContext = {
  root: string;
  mock: boolean;
  log: Logger;
  /** null = no database (DATABASE_URL unset or dry run): existing prompts come from content/seed only. */
  store: ContentStore | null;
  now?: () => Date;
};

export type SpecSnapshot = { track: GenerationSpec["track"]; lesson: LessonSpec };

type Meta = {
  stage: "generate" | "dedup" | "review";
  createdAt: string;
  lesson: string;
  mock: boolean;
  spec: SpecSnapshot;
};

export type RawFile = {
  meta: Meta & {
    modelKey: ModelKey;
    model: string;
    ok: boolean;
    error?: string;
    attempts: number;
    avoidCount: number;
    requested: { target: number; types: Record<string, number>; difficulties: Record<string, number> };
  };
  cards: GeneratedCard[];
};

export type Candidate = { id: string; modelKey: ModelKey; generatorModel: string; card: GeneratedCard };

export type CandidatesFile = {
  meta: Meta & { models: ModelKey[]; existingCount: number; existingSource: string };
  stats: Partial<Record<ModelKey, { generator: string; generated: number; dropped: number }>>;
  candidates: Candidate[];
  dropped: { id: string; modelKey: ModelKey; prompt: string; reason: string; against: string }[];
};

export type ReviewedEntry = Candidate & {
  reviewerModel: string;
  score: number;
  status: "active" | "rejected";
  statusTags: string[];
  verdict: ReviewVerdict;
  rewriteApplied: boolean;
  rewriteError?: string;
  /** The generator's card, kept when a rewrite replaced it. */
  original?: GeneratedCard;
};

type ReviewMeta = Meta & {
  reviewer: ReviewerKey;
  batches: { batch: number; size: number; ok: boolean; reviewerModel: string; attempts: number; error?: string }[];
};

export type ReviewedFile = { meta: ReviewMeta; cards: ReviewedEntry[]; unreviewed: Candidate[] };
export type RejectedFile = { meta: ReviewMeta; cards: ReviewedEntry[] };

// ---------------------------------------------------------------------------
// Files

export function lessonDir(root: string, lessonSlug: string): string {
  return join(root, lessonSlug);
}

export const artefactPaths = (root: string, lessonSlug: string) => {
  const dir = lessonDir(root, lessonSlug);
  return {
    dir,
    raw: (key: ModelKey) => join(dir, `${key}.raw.json`),
    candidates: join(dir, "candidates.json"),
    reviewed: join(dir, "reviewed.json"),
    rejected: join(dir, "rejected.json"),
  };
};

function writeJson(path: string, data: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
}

function readJson<T>(path: string, hint: string): T {
  if (!existsSync(path)) throw new Error(`${path} not found. ${hint}`);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function loadSpec(path: string): GenerationSpec {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const result = generationSpecSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`${path} is not a valid spec:\n${result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  return result.data;
}

export function selectLessons(spec: GenerationSpec, lessonSlug?: string): LessonSpec[] {
  if (!lessonSlug) return spec.lessons;
  const match = spec.lessons.filter((l) => l.lesson.slug === lessonSlug);
  if (match.length === 0) {
    throw new Error(`lesson "${lessonSlug}" is not in spec ${spec.track.slug}; known: ${spec.lessons.map((l) => l.lesson.slug).join(", ")}`);
  }
  return match;
}

export function hierarchyOf(snapshot: SpecSnapshot): LessonHierarchy {
  return {
    track: snapshot.track,
    module: snapshot.lesson.module,
    lesson: snapshot.lesson.lesson,
  };
}

function meta(ctx: StageContext, stage: Meta["stage"], snapshot: SpecSnapshot): Meta {
  return {
    stage,
    createdAt: (ctx.now?.() ?? new Date()).toISOString(),
    lesson: snapshot.lesson.lesson.slug,
    mock: ctx.mock,
    spec: snapshot,
  };
}

/** Existing prompts for a lesson: seed files, plus the database when a store is available. */
export async function existingPromptItems(
  ctx: StageContext,
  snapshot: SpecSnapshot,
): Promise<{ items: PromptItem[]; source: string }> {
  const h = hierarchyOf(snapshot);
  const seed = seedPromptInputs(h);
  if (!ctx.store) return { items: seed, source: "content/seed" };
  const db = await ctx.store.lessonPromptInputs(h);
  return { items: [...db, ...seed], source: "database + content/seed" };
}

// ---------------------------------------------------------------------------
// Stage 1: generate

export async function runGenerate(
  ctx: StageContext,
  spec: GenerationSpec,
  lessonSpec: LessonSpec,
  models: ModelKey[],
  provider: LlmProvider,
): Promise<RawFile[]> {
  const snapshot: SpecSnapshot = { track: spec.track, lesson: lessonSpec };
  const paths = artefactPaths(ctx.root, lessonSpec.lesson.slug);
  const { items } = await existingPromptItems(ctx, snapshot);

  // Also avoid cards accepted by an earlier pipeline run that may not be loaded yet.
  const previous = existsSync(paths.reviewed)
    ? readJson<ReviewedFile>(paths.reviewed, "").cards.map((e) => cardHashInput(e.card))
    : [];
  const existingPrompts = [...items.map((i) => i.prompt), ...previous];

  const requested = {
    target: lessonSpec.target,
    types: typeCounts(lessonSpec.target, lessonSpec.typeMix),
    difficulties: difficultyCounts(lessonSpec.target, lessonSpec.difficultyMix),
  };

  // Each model produces its own full set independently, so run them concurrently.
  const results = await Promise.all(
    models.map(async (key) => {
      ctx.log(`[${lessonSpec.lesson.slug}] generate ${key} (${provider.name}), avoiding ${existingPrompts.length} existing prompt(s)`);
      const result = await provider.generate(key, { spec, lessonSpec, existingPrompts });
      const file: RawFile = {
        meta: {
          ...meta(ctx, "generate", snapshot),
          modelKey: key,
          model: result.model,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.error }),
          attempts: result.attempts,
          avoidCount: existingPrompts.length,
          requested,
        },
        cards: result.ok ? result.cards : [],
      };
      writeJson(paths.raw(key), file);
      if (result.ok) {
        const note = result.cards.length === lessonSpec.target ? "" : ` (asked for ${lessonSpec.target})`;
        ctx.log(`[${lessonSpec.lesson.slug}] ${key}: ${result.cards.length} card(s) from ${result.model}${note}`);
      } else {
        ctx.log(`[${lessonSpec.lesson.slug}] ${key}: batch dropped: ${result.error}`);
      }
      return file;
    }),
  );
  return results;
}

// ---------------------------------------------------------------------------
// Stage 2: dedup (cross-model + existing)

export async function runDedup(ctx: StageContext, lessonSlug: string, models: ModelKey[] = [...MODEL_KEYS]): Promise<CandidatesFile> {
  const paths = artefactPaths(ctx.root, lessonSlug);
  const raws = models
    .filter((key) => existsSync(paths.raw(key)))
    .map((key) => readJson<RawFile>(paths.raw(key), ""));
  if (raws.length === 0) {
    throw new Error(`no <model>.raw.json in ${paths.dir}. Run \`pnpm generate --spec <file> --lesson ${lessonSlug}\` first.`);
  }
  const snapshot = raws[0].meta.spec;
  const { items: existing, source } = await existingPromptItems(ctx, snapshot);

  // Candidates in --models order, so the earlier model wins collisions (Opus first by default).
  const candidates: (Candidate & PromptItem)[] = raws.flatMap((raw) =>
    raw.cards.map((card, i) => ({
      id: `${raw.meta.modelKey}-${i}`,
      prompt: cardHashInput(card),
      modelKey: raw.meta.modelKey,
      generatorModel: raw.meta.model,
      card,
    })),
  );
  const { kept, dropped } = dedupeAgainst(candidates, existing);

  const stats: CandidatesFile["stats"] = {};
  for (const raw of raws) {
    stats[raw.meta.modelKey] = {
      generator: raw.meta.model,
      generated: raw.cards.length,
      dropped: dropped.filter((d) => d.item.modelKey === raw.meta.modelKey).length,
    };
  }

  const file: CandidatesFile = {
    meta: {
      ...meta(ctx, "dedup", snapshot),
      models: raws.map((r) => r.meta.modelKey),
      existingCount: existing.length,
      existingSource: source,
    },
    stats,
    candidates: kept.map(({ id, modelKey, generatorModel, card }) => ({ id, modelKey, generatorModel, card })),
    dropped: dropped.map((d) => ({
      id: d.item.id,
      modelKey: d.item.modelKey,
      prompt: d.item.card.prompt,
      reason: d.reason,
      against: d.against,
    })),
  };
  writeJson(paths.candidates, file);
  ctx.log(`[${lessonSlug}] dedup: ${kept.length} kept, ${dropped.length} dropped (against ${existing.length} existing from ${source})`);
  return file;
}

// ---------------------------------------------------------------------------
// Stage 3: review

export async function runReview(
  ctx: StageContext,
  lessonSlug: string,
  reviewer: ReviewerKey,
  provider: LlmProvider,
  batchSize = REVIEW_BATCH_SIZE,
): Promise<{ reviewed: ReviewedFile; rejected: RejectedFile }> {
  const paths = artefactPaths(ctx.root, lessonSlug);
  const candidatesFile = readJson<CandidatesFile>(paths.candidates, `Run \`pnpm dedup --lesson ${lessonSlug}\` first.`);
  const { candidates } = candidatesFile;
  const snapshot = candidatesFile.meta.spec;

  const accepted: ReviewedEntry[] = [];
  const rejectedEntries: ReviewedEntry[] = [];
  const unreviewed: Candidate[] = [];
  const batches: ReviewMeta["batches"] = [];

  for (let start = 0, batch = 0; start < candidates.length; start += batchSize, batch++) {
    const slice = candidates.slice(start, start + batchSize);
    const result = await provider.review({
      cards: slice.map((c) => c.card),
      reviewer,
      lessonTitle: snapshot.lesson.lesson.title,
    });
    batches.push({
      batch,
      size: slice.length,
      ok: result.ok,
      reviewerModel: result.model,
      attempts: result.attempts,
      ...(result.ok ? {} : { error: result.error }),
    });
    if (!result.ok) {
      ctx.log(`[${lessonSlug}] review batch ${batch}: failed (${result.error}); ${slice.length} card(s) left unreviewed`);
      unreviewed.push(...slice);
      continue;
    }
    const byIndex = new Map<number, ReviewVerdict>();
    for (const v of result.verdicts) if (!byIndex.has(v.index)) byIndex.set(v.index, v);
    slice.forEach((candidate, i) => {
      const verdict = byIndex.get(i);
      if (!verdict) {
        unreviewed.push(candidate);
        return;
      }
      const applied = applyVerdict(candidate.card, verdict);
      const entry: ReviewedEntry = {
        ...candidate,
        card: applied.card,
        reviewerModel: result.model,
        score: applied.score,
        status: applied.status,
        statusTags: applied.statusTags,
        verdict,
        rewriteApplied: applied.rewriteApplied,
        ...(applied.rewriteError ? { rewriteError: applied.rewriteError } : {}),
        ...(applied.rewriteApplied ? { original: candidate.card } : {}),
      };
      (applied.status === "active" ? accepted : rejectedEntries).push(entry);
    });
    ctx.log(`[${lessonSlug}] review batch ${batch}: ${slice.length} card(s) by ${result.model}`);
  }

  const reviewMeta: ReviewMeta = { ...meta(ctx, "review", snapshot), reviewer, batches };
  const reviewed: ReviewedFile = { meta: reviewMeta, cards: accepted, unreviewed };
  const rejected: RejectedFile = { meta: reviewMeta, cards: rejectedEntries };
  writeJson(paths.reviewed, reviewed);
  writeJson(paths.rejected, rejected);
  ctx.log(
    `[${lessonSlug}] review: ${accepted.length} accepted, ${rejectedEntries.length} rejected, ${unreviewed.length} unreviewed`,
  );
  return { reviewed, rejected };
}

// ---------------------------------------------------------------------------
// Stage 4: load

export type ModelSummary = {
  modelKey: string;
  generator: string;
  generated: number;
  deduped: number;
  active: number;
  polish: number;
  rejected: number;
  unreviewed: number;
};

export type LoadSummary = {
  lesson: string;
  dryRun: boolean;
  rows: ModelSummary[];
  toInsert: number;
  insert?: InsertResult;
  invalid: string[];
};

/** Turns an accepted review entry into a DB row: provenance + score, plus `needs-polish` for score 3. */
export function reviewedToRow(entry: ReviewedEntry, lessonId: number): NewCard {
  const card = cardSchema.parse({
    ...entry.card,
    generatorModel: entry.generatorModel,
    reviewerModel: entry.reviewerModel,
    reviewScore: entry.score,
  });
  const row = toCardRow(card, lessonId);
  return { ...row, tags: [...new Set([...(row.tags ?? []), ...entry.statusTags])] };
}

export async function runLoad(ctx: StageContext, lessonSlug: string, dryRun: boolean): Promise<LoadSummary> {
  const paths = artefactPaths(ctx.root, lessonSlug);
  const reviewed = readJson<ReviewedFile>(paths.reviewed, `Run \`pnpm review --lesson ${lessonSlug}\` first.`);
  const rejected = existsSync(paths.rejected) ? readJson<RejectedFile>(paths.rejected, "") : { cards: [] };
  const candidates = existsSync(paths.candidates) ? readJson<CandidatesFile>(paths.candidates, "") : null;

  const invalid: string[] = [];
  const loadable = reviewed.cards.filter((entry) => {
    if (entry.status !== "active") return false;
    const ok = cardSchema.safeParse(entry.card).success;
    if (!ok) invalid.push(entry.id);
    return ok;
  });

  const keys = [
    ...new Set<string>([
      ...Object.keys(candidates?.stats ?? {}),
      ...reviewed.cards.map((e) => e.modelKey),
      ...rejected.cards.map((e) => e.modelKey),
    ]),
  ];
  const rows: ModelSummary[] = keys.map((key) => {
    const stat = candidates?.stats[key as ModelKey];
    const mine = loadable.filter((e) => e.modelKey === key);
    return {
      modelKey: key,
      generator: stat?.generator ?? mine[0]?.generatorModel ?? "?",
      generated: stat?.generated ?? 0,
      deduped: stat?.dropped ?? 0,
      active: mine.filter((e) => e.score >= 4).length,
      polish: mine.filter((e) => e.score === 3).length,
      rejected: rejected.cards.filter((e) => e.modelKey === key).length,
      unreviewed: reviewed.unreviewed.filter((c) => c.modelKey === key).length,
    };
  });

  const summary: LoadSummary = { lesson: lessonSlug, dryRun, rows, toInsert: loadable.length, invalid };
  if (dryRun || loadable.length === 0) return summary;
  if (!ctx.store) throw new Error("load needs a database (set DATABASE_URL) unless --dry-run is given");

  const h = hierarchyOf(reviewed.meta.spec);
  summary.insert = await insertLessonCards(ctx.store, h, (lessonId) => loadable.map((e) => reviewedToRow(e, lessonId)));
  return summary;
}

export function formatSummary(summary: LoadSummary): string {
  const header = ["model", "generator", "generated", "deduped", "active", "polish", "rejected", "unreviewed"];
  const body = summary.rows.map((r) => [
    r.modelKey,
    r.generator,
    String(r.generated),
    String(r.deduped),
    String(r.active),
    String(r.polish),
    String(r.rejected),
    String(r.unreviewed),
  ]);
  const total = ["total", "", ...[2, 3, 4, 5, 6, 7].map((c) => String(body.reduce((n, row) => n + Number(row[c]), 0)))];
  const table = [header, ...body, total];
  const widths = header.map((_, c) => Math.max(...table.map((row) => row[c].length)));
  const line = (row: string[]) => row.map((cell, c) => (c < 2 ? cell.padEnd(widths[c]) : cell.padStart(widths[c]))).join("  ");
  const out = [`Lesson ${summary.lesson}${summary.dryRun ? " (dry run: database untouched)" : ""}`, line(header), line(widths.map((w) => "-".repeat(w))), ...body.map(line), line(total)];
  if (summary.insert) {
    out.push(`DB: ${summary.insert.inserted} inserted, ${summary.insert.skipped} skipped (prompt_hash already in lesson)`);
  } else if (summary.dryRun) {
    out.push(`Would insert up to ${summary.toInsert} card(s) (active + needs-polish); hash collisions are skipped at load time.`);
  }
  if (summary.invalid.length > 0) out.push(`Skipped ${summary.invalid.length} invalid card(s): ${summary.invalid.join(", ")}`);
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Whole pipeline for one lesson

export async function runLessonPipeline(
  ctx: StageContext,
  spec: GenerationSpec,
  lessonSpec: LessonSpec,
  opts: { models: ModelKey[]; reviewer: ReviewerKey; provider: LlmProvider; dryRun: boolean },
): Promise<LoadSummary> {
  const slug = lessonSpec.lesson.slug;
  await runGenerate(ctx, spec, lessonSpec, opts.models, opts.provider);
  const candidates = await runDedup(ctx, slug, opts.models);
  if (candidates.candidates.length === 0) ctx.log(`[${slug}] nothing left after dedup`);
  await runReview(ctx, slug, opts.reviewer, opts.provider);
  return runLoad(ctx, slug, opts.dryRun);
}
