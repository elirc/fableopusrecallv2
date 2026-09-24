import type { CardPayload, CardStatus, CardType } from "@/db/schema";

// Pure seed/load planner (O7, F3). Compares the cards a file wants in a lesson with the
// rows already in that lesson, keyed by prompt_hash, and decides what to write. No DB access,
// so every branch is unit-tested (tests/seed-plan.test.ts). Applying a plan never touches
// card_states: learning state survives content edits (PLAN-M1 CHALLENGE 1).

/** Content columns a seed file owns. Provenance, status and timestamps are not compared. */
export const CONTENT_FIELDS = ["type", "prompt", "answer", "explanation", "payload", "tags", "difficulty"] as const;
export type ContentField = (typeof CONTENT_FIELDS)[number];

export type PlanCard = {
  promptHash: string;
  type: CardType;
  prompt: string;
  answer: string;
  explanation: string;
  payload: CardPayload;
  tags: string[];
  difficulty: number;
};

export type ExistingCard = PlanCard & {
  id: number;
  status: CardStatus;
  /** Set on every card loaded by the M2 pipeline; null for human seed cards. */
  reviewerModel: string | null;
};

export type PlanOptions = {
  /** false = `--no-update`: hash matches are left alone even when content differs (old behaviour). */
  update?: boolean;
  /** `--retire-missing`: seed-owned DB cards absent from the input are retired (card_states kept). */
  retireMissing?: boolean;
  /**
   * A duplicate prompt_hash within the input throws by default (a seed file must not contain one).
   * The M2 load stage passes true: the first occurrence wins and the rest are reported as duplicates.
   */
  allowDuplicates?: boolean;
};

export type PlannedUpdate<R> = { id: number; row: R; changed: ContentField[] };

export type SeedPlan<R extends PlanCard> = {
  insert: R[];
  update: PlannedUpdate<R>[];
  /** Hash matches with identical content, plus differing ones when updates are disabled. */
  unchanged: R[];
  /** Hash matches whose content differs but were left alone because of `update: false`. */
  outdated: PlannedUpdate<R>[];
  /** Duplicates dropped when `allowDuplicates` is set. */
  duplicates: R[];
  /** Non-retired, seed-owned DB cards whose hash is not in the input. */
  missingFromFile: ExistingCard[];
  /** Subset of `missingFromFile` to retire (empty unless `retireMissing`). */
  retire: ExistingCard[];
};

export class DuplicateHashError extends Error {
  constructor(readonly collisions: [first: string, dup: string][]) {
    super(`duplicate prompt_hash in one input:\n${collisions.map(([a, b]) => `  - "${b}" collides with "${a}"`).join("\n")}`);
    this.name = "DuplicateHashError";
  }
}

/** JSON with sorted object keys, so jsonb round-trips (which reorder keys) compare equal. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function changedFields(existing: PlanCard, next: PlanCard): ContentField[] {
  return CONTENT_FIELDS.filter((f) => stableJson(existing[f]) !== stableJson(next[f]));
}

/**
 * A DB card the seed file is responsible for. Cards loaded by the M2 pipeline share lessons
 * with seed files but always carry a reviewer model; they are never reported missing or retired.
 */
export function isSeedOwned(row: ExistingCard): boolean {
  return row.reviewerModel === null;
}

export function planSeed<R extends PlanCard>(existing: ExistingCard[], input: R[], opts: PlanOptions = {}): SeedPlan<R> {
  const update = opts.update ?? true;
  const byHash = new Map(existing.map((row) => [row.promptHash, row]));
  const plan: SeedPlan<R> = { insert: [], update: [], unchanged: [], outdated: [], duplicates: [], missingFromFile: [], retire: [] };

  const seen = new Map<string, R>();
  const collisions: [string, string][] = [];
  for (const card of input) {
    const first = seen.get(card.promptHash);
    if (first) {
      collisions.push([first.prompt, card.prompt]);
      plan.duplicates.push(card);
      continue;
    }
    seen.set(card.promptHash, card);

    const row = byHash.get(card.promptHash);
    if (!row) {
      plan.insert.push(card);
      continue;
    }
    const changed = changedFields(row, card);
    if (changed.length === 0) {
      plan.unchanged.push(card);
    } else if (update) {
      plan.update.push({ id: row.id, row: card, changed });
    } else {
      plan.unchanged.push(card);
      plan.outdated.push({ id: row.id, row: card, changed });
    }
  }
  if (collisions.length > 0 && !opts.allowDuplicates) throw new DuplicateHashError(collisions);

  plan.missingFromFile = existing.filter((row) => row.status !== "retired" && isSeedOwned(row) && !seen.has(row.promptHash));
  if (opts.retireMissing) plan.retire = [...plan.missingFromFile];
  return plan;
}
