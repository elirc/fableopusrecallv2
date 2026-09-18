import { z } from "zod";
import type { NewCard } from "@/db/schema";
import { promptHash } from "@/lib/dedup";

import { BLANK, CLOZE_LANGUAGES, MAX_TAGS } from "@/lib/cards/constants";

export { BLANK, CLOZE_LANGUAGES, MAX_TAGS };

const nonEmpty = (label: string) => z.string().trim().min(1, `${label} must not be empty`);

const tagsSchema = z
  .array(z.string())
  .default([])
  .transform((tags) => {
    const seen = new Set<string>();
    for (const raw of tags) {
      const t = raw.trim().toLowerCase();
      if (t && !seen.has(t)) seen.add(t);
    }
    return [...seen];
  })
  .refine((tags) => tags.length <= MAX_TAGS, { message: `at most ${MAX_TAGS} tags` });

const baseFields = {
  prompt: nonEmpty("prompt"),
  explanation: nonEmpty("explanation"),
  tags: tagsSchema,
  difficulty: z.number().int().min(1).max(3),
  generatorModel: z.string().trim().min(1).default("human-seed"),
  reviewerModel: z.string().trim().min(1).optional(),
  reviewScore: z.number().int().min(1).max(5).optional(),
};

export const basicCardSchema = z.object({
  type: z.literal("basic"),
  ...baseFields,
  answer: nonEmpty("answer"),
});

export const mcqCardSchema = z.object({
  type: z.literal("mcq"),
  ...baseFields,
  choices: z
    .array(z.string().trim().min(1, "choice must not be empty"))
    .length(4, "mcq needs exactly 4 choices")
    .refine((c) => new Set(c).size === c.length, { message: "mcq choices must be distinct" }),
  answerIndex: z.number().int().min(0).max(3),
});

export const clozeCardSchema = z.object({
  type: z.literal("cloze"),
  ...baseFields,
  code: z.string().refine((code) => code.includes(BLANK), { message: `code must contain the blank marker ${BLANK}` }),
  language: z.enum(CLOZE_LANGUAGES),
  answer: nonEmpty("answer"),
});

// Discriminated-union members must be plain ZodObjects, so cross-field rules live here.
export const cardSchema = z
  .discriminatedUnion("type", [basicCardSchema, mcqCardSchema, clozeCardSchema])
  .superRefine((card, ctx) => {
    if (card.type === "cloze") {
      const blanks = countBlanks(card.code);
      const answers = card.answer.split(" | ").length;
      if (blanks !== answers) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["answer"],
          message: `code has ${blanks} blank(s) but answer lists ${answers} value(s) separated by ' | '`,
        });
      }
    }
  });

export const seedFileSchema = z.object({
  track: z.object({
    slug: nonEmpty("track.slug"),
    title: nonEmpty("track.title"),
    description: z.string().trim().default(""),
    sortOrder: z.number().int().default(0),
  }),
  module: z.object({
    slug: nonEmpty("module.slug"),
    title: nonEmpty("module.title"),
    sortOrder: z.number().int().default(0),
  }),
  lesson: z.object({
    slug: nonEmpty("lesson.slug"),
    title: nonEmpty("lesson.title"),
    sortOrder: z.number().int().default(0),
  }),
  cards: z.array(cardSchema).min(1, "a seed file needs at least one card"),
});

export type BasicCard = z.infer<typeof basicCardSchema>;
export type McqCard = z.infer<typeof mcqCardSchema>;
export type ClozeCard = z.infer<typeof clozeCardSchema>;
export type CardInput = z.infer<typeof cardSchema>;
export type SeedFile = z.infer<typeof seedFileSchema>;

export function countBlanks(code: string): number {
  return code.split(BLANK).length - 1;
}

/**
 * Text that identifies a card for dedup. Cloze prompts are often generic
 * ("Fill in the blanks."), so the code is part of the identity for that type.
 */
export function cardHashInput(card: Pick<CardInput, "type" | "prompt"> & { code?: string }): string {
  return card.type === "cloze" ? `${card.prompt}\n${card.code ?? ""}` : card.prompt;
}

export function toCardRow(card: CardInput, lessonId: number): NewCard {
  const common = {
    lessonId,
    type: card.type,
    prompt: card.prompt,
    explanation: card.explanation,
    tags: card.tags,
    difficulty: card.difficulty,
    generatorModel: card.generatorModel,
    reviewerModel: card.reviewerModel ?? null,
    reviewScore: card.reviewScore ?? null,
    promptHash: promptHash(cardHashInput(card)),
  };
  switch (card.type) {
    case "basic":
      return { ...common, answer: card.answer, payload: {} };
    case "mcq":
      return {
        ...common,
        answer: card.choices[card.answerIndex],
        payload: { choices: card.choices, answerIndex: card.answerIndex },
      };
    case "cloze":
      return { ...common, answer: card.answer, payload: { code: card.code, language: card.language } };
  }
}
