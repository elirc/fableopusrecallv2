import { z } from "zod";
import type { CardPayload, CardStatus, CardType, FlagReason, NewCard } from "@/db/schema";
import { cardSchema, toCardRow, type CardInput } from "@/lib/cards/schema";
import { CURATION_ACTIONS, generatedCardShape, type CurationVerdict, type GeneratedCard } from "@/lib/llm/schemas";

// Pure curation logic (docs/PLAN-M2-M4.md §M3): candidate thresholds, verdict -> action
// planning, apply planning against a DB snapshot, and the Markdown report. No I/O here;
// the queries live in src/lib/queries/curation.ts and the CLI in scripts/curate.ts.

// ---------------------------------------------------------------------------
// Selection thresholds

/** (b) at least this many reviews ... */
export const MIN_REVIEWS_FOR_AGAIN_RATE = 4;
/** ... and at least this share of them graded Again. */
export const AGAIN_RATE_THRESHOLD = 0.5;
/** (c) Review-state cards (ts-fsrs State.Review = 2) ... */
export const REVIEW_STATE = 2;
/** ... with stability below this many days ... */
export const LOW_STABILITY_DAYS = 3;
/** ... after at least this many reps. */
export const MIN_REPS_FOR_STABILITY = 6;
/** Cards per reviewer call. */
export const CURATION_BATCH_SIZE = 8;
/** ts-fsrs Rating.Again. */
export const AGAIN_RATING = 1;

export const CANDIDATE_REASONS = ["flag", "again-rate", "low-stability"] as const;
export type CandidateReason = (typeof CANDIDATE_REASONS)[number];

export type CardStats = {
  reviews: number;
  again: number;
  /** card_states columns; null when the card has no state row. */
  state: number | null;
  reps: number;
  lapses: number;
  stability: number;
};

export function againRate(stats: Pick<CardStats, "reviews" | "again">): number {
  return stats.reviews > 0 ? stats.again / stats.reviews : 0;
}

export function isHighAgainRate(stats: Pick<CardStats, "reviews" | "again">): boolean {
  return stats.reviews >= MIN_REVIEWS_FOR_AGAIN_RATE && againRate(stats) >= AGAIN_RATE_THRESHOLD;
}

export function isLowStability(stats: Pick<CardStats, "state" | "stability" | "reps">): boolean {
  return stats.state === REVIEW_STATE && stats.stability < LOW_STABILITY_DAYS && stats.reps >= MIN_REPS_FOR_STABILITY;
}

/** Why a card is up for curation; empty means it should not be selected. */
export function candidateReasons(openFlags: number, stats: CardStats | null): CandidateReason[] {
  const reasons: CandidateReason[] = [];
  if (openFlags > 0) reasons.push("flag");
  if (stats && isHighAgainRate(stats)) reasons.push("again-rate");
  if (stats && isLowStability(stats)) reasons.push("low-stability");
  return reasons;
}

// ---------------------------------------------------------------------------
// Candidates (also the `--from-file` format)

const flagReasonSchema = z.enum(["wrong", "unclear", "too_easy", "duplicate"] satisfies FlagReason[]);

export const candidateFlagSchema = z.object({
  id: z.number().int(),
  reason: flagReasonSchema,
  note: z.string().nullable().default(null),
  createdAt: z.string().optional(),
});

export const cardStatsSchema = z.object({
  reviews: z.number().int().min(0),
  again: z.number().int().min(0),
  state: z.number().int().min(0).max(3).nullable(),
  reps: z.number().int().min(0),
  lapses: z.number().int().min(0),
  stability: z.number().min(0),
});

export const siblingSchema = z.object({
  id: z.number().int(),
  type: z.enum(["basic", "mcq", "cloze"] satisfies CardType[]),
  prompt: z.string(),
});

export const candidateSchema = z.object({
  cardId: z.number().int().positive(),
  lessonId: z.number().int().positive(),
  lessonTitle: z.string(),
  status: z.enum(["active", "flagged", "retired"] satisfies CardStatus[]),
  card: generatedCardShape,
  flags: z.array(candidateFlagSchema).default([]),
  stats: cardStatsSchema.nullable().default(null),
  reasons: z.array(z.enum(CANDIDATE_REASONS)).default([]),
  siblings: z.array(siblingSchema).default([]),
});

export const candidatesFileSchema = z.object({ candidates: z.array(candidateSchema) });

export type CandidateFlag = z.infer<typeof candidateFlagSchema>;
export type Sibling = z.infer<typeof siblingSchema>;
export type Candidate = z.infer<typeof candidateSchema>;

/** A `cards` row's content columns back in card-contract shape (payload unpacked). */
export type CardContentRow = {
  type: CardType;
  prompt: string;
  answer: string;
  explanation: string;
  payload: CardPayload;
  tags: string[];
  difficulty: number;
};

export function rowToCard(row: CardContentRow): GeneratedCard {
  const base = { prompt: row.prompt, explanation: row.explanation, tags: row.tags, difficulty: row.difficulty };
  switch (row.type) {
    case "basic":
      return { type: "basic", ...base, answer: row.answer };
    case "mcq":
      return { type: "mcq", ...base, choices: row.payload.choices ?? [], answerIndex: row.payload.answerIndex ?? 0 };
    case "cloze":
      return {
        type: "cloze",
        ...base,
        code: row.payload.code ?? "",
        language: (row.payload.language ?? "js") as Extract<GeneratedCard, { type: "cloze" }>["language"],
        answer: row.answer,
      };
  }
}

/** Priority for `--limit`: flagged first, then worst Again-rate, then lowest stability, then id. */
function priority(c: Candidate): [number, number, number, number] {
  return [
    c.flags.length > 0 ? 0 : 1,
    -(c.stats ? againRate(c.stats) : 0),
    c.stats ? c.stats.stability : Number.POSITIVE_INFINITY,
    c.cardId,
  ];
}

/**
 * De-duplicates candidates by card id (merging flags and reasons), drops retired cards and
 * anything with no reason left, recomputes reasons from the thresholds, orders by priority
 * and applies the limit.
 */
export function finalizeCandidates(input: Candidate[], limit?: number): Candidate[] {
  const byId = new Map<number, Candidate>();
  for (const c of input) {
    const prev = byId.get(c.cardId);
    if (!prev) {
      byId.set(c.cardId, { ...c, flags: [...c.flags], reasons: [...c.reasons], siblings: [...c.siblings] });
      continue;
    }
    const flagIds = new Set(prev.flags.map((f) => f.id));
    for (const f of c.flags) if (!flagIds.has(f.id)) prev.flags.push(f);
    const sibIds = new Set(prev.siblings.map((s) => s.id));
    for (const s of c.siblings) if (!sibIds.has(s.id)) prev.siblings.push(s);
    prev.stats ??= c.stats;
    prev.reasons = [...new Set([...prev.reasons, ...c.reasons])];
  }
  const out: Candidate[] = [];
  for (const c of byId.values()) {
    if (c.status === "retired") continue;
    // Reasons are always recomputed from the flags and stats; supplied ones are not trusted.
    const reasons = candidateReasons(c.flags.length, c.stats);
    if (reasons.length === 0) continue;
    out.push({ ...c, reasons, siblings: c.siblings.filter((s) => s.id !== c.cardId) });
  }
  out.sort((a, b) => {
    const pa = priority(a);
    const pb = priority(b);
    for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  });
  return limit !== undefined ? out.slice(0, Math.max(0, limit)) : out;
}

export function chunk<T>(items: T[], size = CURATION_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Verdicts -> actions (the curation file)

const actionBase = {
  cardId: z.number().int().positive(),
  lessonId: z.number().int().positive(),
  lessonTitle: z.string(),
  /** The prompt as it was when curated (for the report and stale checks). */
  prompt: z.string(),
  reasons: z.array(z.enum(CANDIDATE_REASONS)),
  rationale: z.string(),
  model: z.string(),
};

export const curationActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("fix"), ...actionBase, card: generatedCardShape }),
  z.object({ action: z.literal("merge"), ...actionBase, keepCardId: z.number().int().positive() }),
  z.object({ action: z.literal("retire"), ...actionBase }),
  z.object({ action: z.literal("keep"), ...actionBase, note: z.string().optional() }),
]);

export const curationFileSchema = z.object({
  version: z.literal(1),
  createdAt: z.string(),
  reviewer: z.string(),
  mock: z.boolean(),
  actions: z.array(curationActionSchema),
  /** Candidates with no usable verdict (failed batch, missing index). Nothing is applied for them. */
  skipped: z.array(z.object({ cardId: z.number().int(), prompt: z.string(), error: z.string() })),
});

export type CurationAction = z.infer<typeof curationActionSchema>;
export type CurationFile = z.infer<typeof curationFileSchema>;

/** One reviewer batch outcome, aligned with the candidates sent in it. */
export type BatchOutcome =
  | { ok: true; model: string; candidates: Candidate[]; verdicts: CurationVerdict[] }
  | { ok: false; model: string; candidates: Candidate[]; error: string };

function issuesLine(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

/**
 * Turns one verdict into an action. Invalid fixes and merges into a card that is not a
 * sibling are downgraded to `keep` with a note; the rationale is preserved.
 */
export function verdictToAction(c: Candidate, v: CurationVerdict, model: string): CurationAction {
  const base = {
    cardId: c.cardId,
    lessonId: c.lessonId,
    lessonTitle: c.lessonTitle,
    prompt: c.card.prompt,
    reasons: c.reasons,
    rationale: v.rationale.replace(/\s+/g, " ").trim(),
    model,
  };
  const keep = (note: string): CurationAction => ({ action: "keep", ...base, note });
  switch (v.action) {
    case "keep":
      return { action: "keep", ...base };
    case "retire":
      return { action: "retire", ...base };
    case "merge": {
      if (v.keepCardId === null) return keep("merge downgraded: no keepCardId");
      if (v.keepCardId === c.cardId) return keep("merge downgraded: keepCardId is the card itself");
      if (!c.siblings.some((s) => s.id === v.keepCardId)) {
        return keep(`merge downgraded: card ${v.keepCardId} is not a sibling in this lesson`);
      }
      return { action: "merge", ...base, keepCardId: v.keepCardId };
    }
    case "fix": {
      if (!v.card) return keep("fix downgraded: no card supplied");
      const checked = cardSchema.safeParse(v.card);
      if (!checked.success) return keep(`fix downgraded: invalid card (${issuesLine(checked.error)})`);
      return { action: "fix", ...base, card: v.card };
    }
  }
}

/**
 * Plans the curation file from reviewer outcomes. First verdict per index wins; candidates
 * without a verdict are listed in `skipped`. A merge whose kept card is itself retired or
 * merged in the same plan is downgraded to keep (no merge chains or cycles).
 */
export function planCuration(
  outcomes: BatchOutcome[],
  meta: { reviewer: string; mock: boolean; createdAt: string },
): CurationFile {
  const actions: CurationAction[] = [];
  const skipped: CurationFile["skipped"] = [];
  for (const o of outcomes) {
    if (!o.ok) {
      for (const c of o.candidates) skipped.push({ cardId: c.cardId, prompt: c.card.prompt, error: o.error });
      continue;
    }
    const byIndex = new Map<number, CurationVerdict>();
    for (const v of o.verdicts) if (!byIndex.has(v.index)) byIndex.set(v.index, v);
    o.candidates.forEach((c, i) => {
      const v = byIndex.get(i);
      if (v) actions.push(verdictToAction(c, v, o.model));
      else skipped.push({ cardId: c.cardId, prompt: c.card.prompt, error: `no verdict for index ${i}` });
    });
  }

  const removed = new Set(actions.filter((a) => a.action === "merge" || a.action === "retire").map((a) => a.cardId));
  const final = actions.map((a): CurationAction => {
    if (a.action !== "merge" || !removed.has(a.keepCardId)) return a;
    const { keepCardId, ...rest } = a;
    return { ...rest, action: "keep", note: `merge downgraded: kept card ${keepCardId} is also being removed` };
  });
  return { version: 1, createdAt: meta.createdAt, reviewer: meta.reviewer, mock: meta.mock, actions: final, skipped };
}

export function countActions(actions: CurationAction[]): Record<(typeof CURATION_ACTIONS)[number], number> {
  const counts = { fix: 0, merge: 0, retire: 0, keep: 0 };
  for (const a of actions) counts[a.action]++;
  return counts;
}

// ---------------------------------------------------------------------------
// Apply planning (against a snapshot of the touched lessons)

export type SnapshotCard = { id: number; lessonId: number; promptHash: string; status: CardStatus };

/** Content columns written by a fix. card_states is never touched. */
export type FixColumns = Pick<
  NewCard,
  "type" | "prompt" | "answer" | "explanation" | "payload" | "tags" | "difficulty" | "promptHash"
>;

export type ApplyOp =
  | { kind: "fix"; cardId: number; columns: FixColumns }
  | { kind: "retire"; cardId: number; via: "merge" | "retire" }
  | { kind: "keep"; cardId: number };

export type ApplyPlan = {
  ops: ApplyOp[];
  /** Cards whose open flags get resolved: every card with an op. */
  resolveFlagsFor: number[];
  warnings: string[];
};

export function fixColumns(card: CardInput, lessonId: number): FixColumns {
  const row = toCardRow(card, lessonId);
  return {
    type: row.type,
    prompt: row.prompt,
    answer: row.answer,
    explanation: row.explanation,
    payload: row.payload,
    tags: row.tags,
    difficulty: row.difficulty,
    promptHash: row.promptHash,
  };
}

/**
 * Validates each action against the current DB state. Skips (with a warning): cards that no
 * longer exist, moved lesson or are already retired; fixes whose new prompt hash collides with
 * another card in the lesson (retired ones included: the unique index covers them) or with
 * another fix in the same file; merges whose kept card is gone or retired.
 */
export function planApply(file: CurationFile, snapshot: SnapshotCard[]): ApplyPlan {
  const byId = new Map(snapshot.map((c) => [c.id, c]));
  const ops: ApplyOp[] = [];
  const warnings: string[] = [];
  const seen = new Set<number>();
  const retiring = new Set(
    file.actions.filter((a) => a.action === "merge" || a.action === "retire").map((a) => a.cardId),
  );
  const claimedHashes = new Map<string, number>(); // `${lessonId}:${hash}` -> cardId (fixes in this file)

  for (const a of file.actions) {
    const label = `card ${a.cardId} (${a.action})`;
    if (seen.has(a.cardId)) {
      warnings.push(`${label}: duplicate action in file; skipped`);
      continue;
    }
    seen.add(a.cardId);
    const current = byId.get(a.cardId);
    if (!current) {
      warnings.push(`${label}: card not found; skipped`);
      continue;
    }
    if (current.lessonId !== a.lessonId) {
      warnings.push(`${label}: card moved to lesson ${current.lessonId}; skipped`);
      continue;
    }
    if (current.status === "retired") {
      warnings.push(`${label}: card already retired; skipped`);
      continue;
    }

    switch (a.action) {
      case "keep":
        ops.push({ kind: "keep", cardId: a.cardId });
        break;
      case "retire":
        ops.push({ kind: "retire", cardId: a.cardId, via: "retire" });
        break;
      case "merge": {
        const kept = byId.get(a.keepCardId);
        if (!kept || kept.status === "retired" || retiring.has(a.keepCardId)) {
          warnings.push(`${label}: kept card ${a.keepCardId} is missing or retired; skipped`);
          break;
        }
        if (kept.lessonId !== a.lessonId) {
          warnings.push(`${label}: kept card ${a.keepCardId} is not in lesson ${a.lessonId}; skipped`);
          break;
        }
        ops.push({ kind: "retire", cardId: a.cardId, via: "merge" });
        break;
      }
      case "fix": {
        const parsed = cardSchema.safeParse(a.card);
        if (!parsed.success) {
          warnings.push(`${label}: invalid card (${issuesLine(parsed.error)}); skipped`);
          break;
        }
        const columns = fixColumns(parsed.data, a.lessonId);
        const clash = snapshot.find(
          (c) => c.lessonId === a.lessonId && c.id !== a.cardId && c.promptHash === columns.promptHash,
        );
        const key = `${a.lessonId}:${columns.promptHash}`;
        const claimed = claimedHashes.get(key);
        if (clash) {
          warnings.push(`${label}: new prompt collides with card ${clash.id} in lesson ${a.lessonId}; skipped`);
          break;
        }
        if (claimed !== undefined) {
          warnings.push(`${label}: new prompt collides with the fix for card ${claimed}; skipped`);
          break;
        }
        claimedHashes.set(key, a.cardId);
        ops.push({ kind: "fix", cardId: a.cardId, columns });
        break;
      }
    }
  }
  return { ops, resolveFlagsFor: ops.map((o) => o.cardId), warnings };
}

export function summarizeApply(plan: ApplyPlan): string {
  const fixes = plan.ops.filter((o) => o.kind === "fix").length;
  const merged = plan.ops.filter((o) => o.kind === "retire" && o.via === "merge").length;
  const retired = plan.ops.filter((o) => o.kind === "retire" && o.via === "retire").length;
  const kept = plan.ops.filter((o) => o.kind === "keep").length;
  return `${fixes} fixed, ${merged} merged, ${retired} retired, ${kept} kept; open flags resolved on ${plan.resolveFlagsFor.length} card(s); ${plan.warnings.length} skipped`;
}

// ---------------------------------------------------------------------------
// Report

/** Escapes a value for a Markdown table cell. */
export function mdCell(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim() || " ";
}

function truncate(s: string, max = 90): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** `date` is the report's local day (the file name); defaults to the UTC day of `createdAt`. */
export function renderReport(file: CurationFile, jsonPath?: string, date?: string): string {
  const counts = countActions(file.actions);
  const lines: string[] = [
    `# Curation report ${date ?? file.createdAt.slice(0, 10)}`,
    "",
    `Reviewer: ${file.reviewer}${file.mock ? " (mock)" : ""}. Generated ${file.createdAt}.`,
    "",
    `${file.actions.length} card(s) reviewed: ${counts.fix} fix, ${counts.merge} merge, ${counts.retire} retire, ${counts.keep} keep. ${file.skipped.length} skipped.`,
    "",
    `Nothing has been applied. To apply: \`pnpm curate --apply ${jsonPath ?? "<this file>.json"}\` (add \`--dry-run\` to preview).`,
    "",
  ];
  if (file.actions.length > 0) {
    lines.push("| Card | Lesson | Selected for | Action | Rationale |", "| --- | --- | --- | --- | --- |");
    for (const a of file.actions) {
      const action =
        a.action === "merge" ? `merge → #${a.keepCardId}` : a.action === "keep" && a.note ? "keep (downgraded)" : a.action;
      const rationale = a.action === "keep" && a.note ? `${a.rationale} _(${a.note})_` : a.rationale;
      lines.push(
        `| #${a.cardId} ${mdCell(truncate(a.prompt, 70))} | ${mdCell(a.lessonTitle)} | ${a.reasons.join(", ")} | ${action} | ${mdCell(rationale)} |`,
      );
    }
    lines.push("");
  }
  const fixes = file.actions.filter((a): a is Extract<CurationAction, { action: "fix" }> => a.action === "fix");
  if (fixes.length > 0) {
    lines.push("## Fixes", "");
    for (const f of fixes) {
      lines.push(`### #${f.cardId}`, "", `- Before: ${truncate(f.prompt, 300)}`, `- After (${f.card.type}): ${truncate(f.card.prompt, 300)}`);
      const card = f.card;
      if (card.type === "mcq") lines.push(`- Choices: ${card.choices.map((c, i) => (i === card.answerIndex ? `**${c}**` : c)).join(" / ")}`);
      else lines.push(`- Answer: ${truncate(card.answer, 300)}`);
      lines.push("");
    }
  }
  if (file.skipped.length > 0) {
    lines.push("## Skipped", "", "| Card | Error |", "| --- | --- |");
    for (const s of file.skipped) lines.push(`| #${s.cardId} ${mdCell(truncate(s.prompt, 70))} | ${mdCell(s.error)} |`);
    lines.push("");
  }
  return lines.join("\n");
}
