import { cardSchema } from "@/lib/cards/schema";
import type { GeneratedCard, ReviewVerdict } from "@/lib/llm/schemas";
import { statusForScore, type ScoreStatus } from "@/lib/review-thresholds";

// Pure reviewer-verdict logic (docs/PLAN-M2-M4.md §M2 Review).

/** min(correctness, clarity, distractors ?? 5): the score implied by the sub-scores. */
export function minRuleScore(v: Pick<ReviewVerdict, "correctness" | "clarity" | "distractors">): number {
  return Math.min(v.correctness, v.clarity, v.distractors ?? 5);
}

/** The loader uses the lower of the reviewer's own `overall` and the min rule. */
export function effectiveScore(v: Pick<ReviewVerdict, "correctness" | "clarity" | "distractors" | "overall">): number {
  return Math.min(v.overall, minRuleScore(v));
}

export type AppliedVerdict = {
  /** The card to keep: the rewrite when it validates, otherwise the original. */
  card: GeneratedCard;
  score: number;
  status: ScoreStatus["status"];
  /** Extra tags implied by the score (e.g. `needs-polish`). */
  statusTags: string[];
  rewriteApplied: boolean;
  /** Why a supplied rewrite was discarded (Zod issues), if it was. */
  rewriteError?: string;
};

/**
 * Applies one verdict to its card. A rewrite is re-validated with the canonical card
 * schema; if it fails, the original card is kept with the verdict's score.
 */
export function applyVerdict(original: GeneratedCard, verdict: ReviewVerdict): AppliedVerdict {
  const score = effectiveScore(verdict);
  const { status, tags } = statusForScore(score);
  let card = original;
  let rewriteApplied = false;
  let rewriteError: string | undefined;

  if (verdict.rewritten) {
    const checked = cardSchema.safeParse(verdict.rewritten);
    if (checked.success) {
      card = verdict.rewritten;
      rewriteApplied = true;
    } else {
      rewriteError = checked.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    }
  }

  return { card, score, status, statusTags: tags, rewriteApplied, rewriteError };
}
