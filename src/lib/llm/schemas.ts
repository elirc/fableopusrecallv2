import { z } from "zod";
import {
  MAX_TAGS,
  basicCardSchema,
  cardSchema,
  clozeCardSchema,
  mcqCardSchema,
} from "@/lib/cards/schema";

// Pure Zod contracts for the M2 generation pipeline (docs/PLAN-M2-M4.md §M2).
// The card shapes are derived from src/lib/cards/schema.ts so there is one card contract.

// ---------------------------------------------------------------------------
// Spec files: content/specs/<track-slug>.json

const slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase kebab-case");

const ratio = z.number().min(0).max(1);

function sumsToOne(mix: Record<string, number>): boolean {
  const total = Object.values(mix).reduce((a, b) => a + b, 0);
  return Math.abs(total - 1) < 0.001;
}

export const typeMixSchema = z
  .object({ basic: ratio, mcq: ratio, cloze: ratio })
  .refine(sumsToOne, { message: "typeMix must sum to 1" });

export const difficultyMixSchema = z
  .object({ "1": ratio, "2": ratio, "3": ratio })
  .refine(sumsToOne, { message: "difficultyMix must sum to 1" });

export const lessonSpecSchema = z.object({
  module: z.object({ slug, title: z.string().trim().min(1), sortOrder: z.number().int() }),
  lesson: z.object({ slug, title: z.string().trim().min(1), sortOrder: z.number().int() }),
  target: z.number().int().min(1).max(60),
  typeMix: typeMixSchema,
  difficultyMix: difficultyMixSchema,
  focus: z.string().trim().min(1),
});

export const generationSpecSchema = z
  .object({
    track: z.object({
      slug,
      title: z.string().trim().min(1),
      description: z.string().trim().default(""),
      sortOrder: z.number().int(),
    }),
    lessons: z.array(lessonSpecSchema).min(1),
  })
  .superRefine((spec, ctx) => {
    const seen = new Set<string>();
    spec.lessons.forEach((l, i) => {
      if (seen.has(l.lesson.slug)) {
        ctx.addIssue({ code: "custom", path: ["lessons", i, "lesson", "slug"], message: `duplicate lesson ${l.lesson.slug}` });
      }
      seen.add(l.lesson.slug);
    });
  });

export type LessonSpec = z.infer<typeof lessonSpecSchema>;
export type GenerationSpec = z.infer<typeof generationSpecSchema>;
export type TypeMix = z.infer<typeof typeMixSchema>;
export type DifficultyMix = z.infer<typeof difficultyMixSchema>;

// ---------------------------------------------------------------------------
// Model output: generated cards (no provenance; the pipeline adds it).
//
// The canonical tag schema uses a transform, which JSON Schema cannot express, so the
// wire shape swaps it for a plain bounded array. Every card is then re-checked against
// the canonical `cardSchema` (cloze blank count, tag normalisation) in a refinement,
// which Zod's JSON-Schema export ignores but `safeParse` enforces.

const provenance = { generatorModel: true, reviewerModel: true, reviewScore: true } as const;
const wireTags = z.array(z.string()).max(MAX_TAGS);

export const generatedBasicSchema = basicCardSchema.omit(provenance).extend({ tags: wireTags });
export const generatedMcqSchema = mcqCardSchema.omit(provenance).extend({ tags: wireTags });
export const generatedClozeSchema = clozeCardSchema.omit(provenance).extend({ tags: wireTags });

/** Structural card shape (what the JSON schema sent to the model describes). */
export const generatedCardShape = z.discriminatedUnion("type", [
  generatedBasicSchema,
  generatedMcqSchema,
  generatedClozeSchema,
]);

export type GeneratedCard = z.infer<typeof generatedCardShape>;

function addCanonicalCardIssues(card: unknown, path: (string | number)[], ctx: z.RefinementCtx): void {
  const result = cardSchema.safeParse(card);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ code: "custom", path: [...path, ...issue.path.map((p) => (typeof p === "symbol" ? String(p) : p))], message: issue.message });
    }
  }
}

export const generatedBatchSchema = z
  .object({ cards: z.array(generatedCardShape).min(1) })
  .superRefine((batch, ctx) => {
    batch.cards.forEach((card, i) => addCanonicalCardIssues(card, ["cards", i], ctx));
  });

export type GeneratedBatch = z.infer<typeof generatedBatchSchema>;

// ---------------------------------------------------------------------------
// Reviewer output

const score = z.number().int().min(1).max(5);

export const reviewVerdictSchema = z.object({
  index: z.number().int().min(0).describe("0-based index of the card in the batch you were given"),
  correctness: score,
  clarity: score,
  distractors: score.nullable().describe("Quality of the wrong choices; null for non-mcq cards"),
  overall: score,
  notes: z.string().describe("One or two sentences justifying the scores"),
  rewritten: generatedCardShape
    .optional()
    .describe("A corrected version of the card when a rewrite would raise its score; omit otherwise"),
});

export const reviewBatchSchema = z.object({ verdicts: z.array(reviewVerdictSchema) });

export type ReviewVerdict = z.infer<typeof reviewVerdictSchema>;
export type ReviewBatch = z.infer<typeof reviewBatchSchema>;

/** Formats Zod issues as short lines to feed back to a model on retry. */
export function formatIssues(error: z.ZodError, max = 20): string[] {
  const lines = error.issues.slice(0, max).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  if (error.issues.length > max) lines.push(`... and ${error.issues.length - max} more issue(s)`);
  return lines;
}

// ---------------------------------------------------------------------------
// Curator output (docs/PLAN-M2-M4.md §M3, `pnpm curate`)

export const CURATION_ACTIONS = ["fix", "merge", "retire", "keep"] as const;
export type CurationActionKind = (typeof CURATION_ACTIONS)[number];

export const curationVerdictSchema = z.object({
  index: z.number().int().min(0).describe("0-based index of the card in the batch you were given"),
  action: z
    .enum(CURATION_ACTIONS)
    .describe("fix = replace the content; merge = retire this card in favour of a sibling; retire = remove; keep = leave as is"),
  rationale: z.string().describe("One line explaining the decision"),
  keepCardId: z
    .number()
    .int()
    .nullable()
    .describe("For merge: the id of the sibling card that already covers this idea; null otherwise"),
  card: generatedCardShape.optional().describe("For fix: the complete corrected card; omit otherwise"),
});

export const curationBatchSchema = z.object({ verdicts: z.array(curationVerdictSchema) });

export type CurationVerdict = z.infer<typeof curationVerdictSchema>;
export type CurationBatch = z.infer<typeof curationBatchSchema>;
