import type { DifficultyMix, GeneratedCard, GenerationSpec, LessonSpec, TypeMix } from "@/lib/llm/schemas";

// Pure prompt builders. System prompts are constants (byte-identical across calls) so the
// provider's prompt cache can reuse them; everything lesson- or batch-specific goes in the
// user message.

/** Card rules, copied from content/AUTHORING.md (kept in code so prompts never depend on the filesystem). */
export const CARD_RULES = `Card rules (the output is validated against these; violations are rejected):
- type is one of basic | mcq | cloze. prompt and explanation are non-empty.
- basic: "answer" is a short, precise answer (a phrase or 1-2 sentences).
- mcq: exactly 4 "choices", all distinct; "answerIndex" 0-3 points at the single correct choice; no "answer" field. Distractors must be plausible to someone who half-knows the topic (common misconceptions, near-miss values), never joke options. Spread the correct index across 0-3 within a lesson.
- cloze: "code" is a realistic snippet containing one or more blanks written exactly as ____ (four underscores). "answer" lists the blank values in order separated by " | " (space, pipe, space), one value per blank. "language" is one of js ts sql bash http json jsx tsx. "prompt" is the instruction, e.g. "Fill the blank so the request is retried safely."
- tags: lowercase, at most 8, 2-5 is typical (topic keywords, not the lesson title).
- difficulty: 1 = definitional, 2 = applied, 3 = subtle / edge case.
- explanation: 1-3 sentences that teach the WHY, not a restatement of the answer.
- Factually correct as of 2026: Node 22+, TS 5.x, React 19, Next 15, Postgres 16/17, MySQL 8.x, Redis 7, Express 5, Fastify 5, pnpm 9/10, Git 2.4x, Docker 27+.
- One defensible answer. No trick questions, no "all of the above", no opinions presented as facts.
- Where a card asserts runtime behaviour (what gets logged, in what order), it must match what actually happens under Node 24.
- Cover the concept from definition to application to edge case. Stay inside the lesson's scope; do not overlap sibling lessons.
- Each card tests one idea. Prompts must be self-contained (no "as above", no references to other cards).`;

export const GENERATION_SYSTEM = `You write spaced-repetition flashcards for an experienced software engineer who is closing gaps in their fundamentals. Cards are reviewed daily in a keyboard-driven app, so each card must be answerable in under 30 seconds and must reward real understanding rather than recall of trivia.

${CARD_RULES}

Output: a JSON object {"cards": [...]} matching the provided schema. Produce exactly the requested number of cards with exactly the requested type and difficulty counts. Never repeat or lightly rephrase a prompt from the "avoid" list; if an idea is already covered there, pick a different angle or a different idea.`;

export const REVIEW_SYSTEM = `You are a meticulous technical reviewer of spaced-repetition flashcards for experienced software engineers. For every card you are given, score it and, when it can be fixed, rewrite it.

${CARD_RULES}

Scoring (integers 1-5):
- correctness: 5 = fully accurate and current; 3 = accurate but imprecise or missing an important caveat; 1 = wrong.
- clarity: 5 = unambiguous with exactly one defensible answer; 3 = answerable but wordy or slightly ambiguous; 1 = confusing or has several defensible answers.
- distractors (mcq only, null otherwise): 5 = every wrong choice is a plausible misconception; 1 = obviously wrong or joke options.
- overall: your holistic judgement. It can never exceed the lowest of the other scores.
Cards scoring 4-5 are kept, 3 are kept but flagged for polish, 1-2 are rejected.

Rewrites: include "rewritten" only when a concrete fix raises the card to at least 4 (correct a fact, sharpen the prompt, replace a weak distractor, fix a cloze blank). The rewrite must follow every card rule and keep the same idea. Score the card as it would stand after your rewrite, if you provide one.

Output: a JSON object {"verdicts": [...]} with exactly one verdict per input card, "index" matching the card's index. Keep "notes" to one or two sentences.`;

export type Prompt = { system: string; user: string };

/**
 * Splits `total` across the mix ratios with the largest-remainder method so the counts
 * always sum to `total` exactly. Ties go to the key listed first.
 */
export function allocate<K extends string>(total: number, mix: Record<K, number>): Record<K, number> {
  const keys = Object.keys(mix) as K[];
  const sum = keys.reduce((s, k) => s + mix[k], 0) || 1;
  const raw = keys.map((k) => ({ k, exact: (mix[k] / sum) * total }));
  const counts = Object.fromEntries(raw.map((r) => [r.k, Math.floor(r.exact)])) as Record<K, number>;
  let remaining = total - raw.reduce((s, r) => s + Math.floor(r.exact), 0);
  const byRemainder = raw
    .map((r, i) => ({ ...r, rem: r.exact - Math.floor(r.exact), i }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const r of byRemainder) {
    if (remaining <= 0) break;
    counts[r.k] += 1;
    remaining--;
  }
  return counts;
}

export function typeCounts(target: number, mix: TypeMix): Record<keyof TypeMix, number> {
  return allocate(target, { basic: mix.basic, mcq: mix.mcq, cloze: mix.cloze });
}

export function difficultyCounts(target: number, mix: DifficultyMix): Record<keyof DifficultyMix, number> {
  return allocate(target, { "1": mix["1"], "2": mix["2"], "3": mix["3"] });
}

export function buildGenerationPrompt(spec: GenerationSpec, lessonSpec: LessonSpec, existingPrompts: string[]): Prompt {
  const types = typeCounts(lessonSpec.target, lessonSpec.typeMix);
  const diffs = difficultyCounts(lessonSpec.target, lessonSpec.difficultyMix);
  const siblings = spec.lessons
    .filter((l) => l.lesson.slug !== lessonSpec.lesson.slug)
    .map((l) => `- ${l.lesson.title}: ${l.focus}`);
  const avoid = [...new Set(existingPrompts.map((p) => p.trim()).filter(Boolean))];

  const user = [
    `Track: ${spec.track.title}${spec.track.description ? ` (${spec.track.description})` : ""}`,
    `Module: ${lessonSpec.module.title}`,
    `Lesson: ${lessonSpec.lesson.title} [${lessonSpec.lesson.slug}]`,
    `Focus: ${lessonSpec.focus}`,
    "",
    `Write exactly ${lessonSpec.target} cards.`,
    `Type counts: ${types.basic} basic, ${types.mcq} mcq, ${types.cloze} cloze.`,
    `Difficulty counts: ${diffs["1"]} at difficulty 1, ${diffs["2"]} at difficulty 2, ${diffs["3"]} at difficulty 3.`,
    "",
    "Sibling lessons in this track (do not cover their material):",
    ...(siblings.length > 0 ? siblings : ["- (none)"]),
    "",
    `Existing prompts to avoid (${avoid.length}); do not duplicate or rephrase any of them:`,
    ...(avoid.length > 0 ? avoid.map((p) => `- ${p.replace(/\s+/g, " ")}`) : ["- (none)"]),
  ].join("\n");

  return { system: GENERATION_SYSTEM, user };
}

export function buildReviewPrompt(cards: GeneratedCard[], lessonTitle?: string): Prompt {
  const payload = cards.map((card, index) => ({ index, ...card }));
  const user = [
    lessonTitle ? `Lesson: ${lessonTitle}` : null,
    `Review these ${cards.length} card(s). Return exactly ${cards.length} verdict(s), indices 0-${cards.length - 1}.`,
    "",
    JSON.stringify(payload, null, 2),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  return { system: REVIEW_SYSTEM, user };
}

/** Appends validation feedback for the single retry allowed after invalid output. */
export function withValidationFeedback(prompt: Prompt, issues: string[]): Prompt {
  return {
    system: prompt.system,
    user: `${prompt.user}\n\nYour previous answer was rejected by the validator. Fix every issue below and answer again with the complete JSON object:\n${issues.map((i) => `- ${i}`).join("\n")}`,
  };
}

// ---------------------------------------------------------------------------
// Curation (docs/PLAN-M2-M4.md §M3, `pnpm curate`)

export const CURATION_SYSTEM = `You curate an existing deck of spaced-repetition flashcards for an experienced software engineer. Each card you are given was selected because the learner flagged it, keeps failing it (high Again rate), or cannot retain it (low stability after many reviews). Decide what to do with each card.

${CARD_RULES}

Actions:
- fix: the idea is worth keeping but the card is wrong, ambiguous, too hard to parse, or has weak distractors. Return the complete corrected card in "card" (same idea, every card rule followed; you may change the type if another type tests the idea better).
- merge: the card duplicates a sibling card in the same lesson. Set "keepCardId" to the sibling's id; this card is retired.
- retire: the card is not worth keeping (trivia, out of scope, unfixable) and no sibling covers it.
- keep: the card is fine as it is; the learner simply finds it hard. A hard but correct card is not a defect.
Use the learner's flag reasons and notes as evidence, not as orders: verify every claim. Prefer fix over retire when the idea matters. Never merge into a card that is not listed as a sibling.

Output: a JSON object {"verdicts": [...]} with exactly one verdict per input card, "index" matching the card's index. "rationale" is one line. "keepCardId" is null unless the action is merge. Include "card" only for fix.`;

export type CurationPromptItem = {
  cardId: number;
  lessonTitle: string;
  card: GeneratedCard;
  flags: { reason: string; note: string | null }[];
  stats: { reviews: number; again: number; reps: number; lapses: number; stability: number; state: number | null } | null;
  reasons: string[];
  siblings: { id: number; type: string; prompt: string }[];
};

export function buildCurationPrompt(items: CurationPromptItem[]): Prompt {
  const payload = items.map((item, index) => ({
    index,
    cardId: item.cardId,
    lesson: item.lessonTitle,
    selectedFor: item.reasons,
    card: item.card,
    flags: item.flags.map((f) => (f.note ? { reason: f.reason, note: f.note } : { reason: f.reason })),
    stats: item.stats
      ? {
          reviews: item.stats.reviews,
          againCount: item.stats.again,
          againRate: item.stats.reviews > 0 ? Math.round((item.stats.again / item.stats.reviews) * 100) / 100 : 0,
          reps: item.stats.reps,
          lapses: item.stats.lapses,
          stabilityDays: Math.round(item.stats.stability * 100) / 100,
        }
      : null,
    siblings: item.siblings.map((s) => ({ id: s.id, type: s.type, prompt: s.prompt.replace(/\s+/g, " ") })),
  }));
  const user = [
    `Curate these ${items.length} card(s). Return exactly ${items.length} verdict(s), indices 0-${items.length - 1}.`,
    "",
    JSON.stringify(payload, null, 2),
  ].join("\n");
  return { system: CURATION_SYSTEM, user };
}
