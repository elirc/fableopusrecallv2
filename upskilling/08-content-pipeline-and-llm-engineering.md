# 08 — Content pipeline and LLM engineering

## Context in this repo

The design is `docs/PLAN-M2-M4.md` §M2. When this entry was written the implementation wasn't committed yet. It landed in `4e5cc5b` (29 files): `src/lib/llm/{schemas,prompts,providers,verdict}.ts`, `scripts/{generate,dedup,review,load,pipeline}.ts`, `scripts/lib/pipeline.ts` and `content/specs/`. The pieces this entry names are at: `minRuleScore`/`effectiveScore` `src/lib/llm/verdict.ts:8-15`, `applyVerdict` `verdict.ts:33`, `withBackoff` `src/lib/llm/providers.ts:84`, the refusal checks `providers.ts:178,220`, the Opus fallback `providers.ts:212`, and `MAX_TOKENS = 16000` `providers.ts:32`. No live LLM call has been made yet (`handoff/README.md`, "Known gaps"), and `content/generated/` doesn't exist in the repo, so the provenance trail described below is still a plan.

The pipeline:

```
content/specs/<track>.json
  -> generate   each model (Opus, Gemini) writes a full set independently -> <model>.raw.json
  -> dedup      exact hash, then token-Jaccard >= 0.8, vs other models AND the DB -> candidates.json
  -> review     reviewer model scores each card 1-5 on correctness/clarity/distractors -> reviewed.json / rejected.json
  -> load       upsert hierarchy, insert cards + empty card_states, provenance columns
```

The parts that already exist in committed code:

- The **single card contract** is `src/lib/cards/schema.ts` (`cardSchema`, `toCardRow`). The handoff says "Do not fork it."
- `src/lib/dedup.ts`: `normalizePrompt`, `promptHash`, `tokenJaccard`, `dedupeAgainst` (`:56`). Earlier candidates win, so model order is precedence.
- `src/lib/review-thresholds.ts:4-8` `statusForScore`: ≥4 active, 3 active + `needs-polish`, ≤2 rejected.
- Provenance columns on `cards`: `generator_model`, `reviewer_model`, `review_score` (`schema.ts:84-86`).

The rule that the reviewer can't grade itself higher than its own sub-scores support, as landed in `src/lib/llm/verdict.ts` (`effectiveScore`):

```ts
export function minRuleScore(v: Pick<ReviewVerdict, "correctness" | "clarity" | "distractors">): number {
  return Math.min(v.correctness, v.clarity, v.distractors ?? 5);
}
export function effectiveScore(v: Pick<ReviewVerdict, "correctness" | "clarity" | "distractors" | "overall">): number {
  return Math.min(v.overall, minRuleScore(v));
}
```

## The junior view vs the senior view

**Junior:** "Call the model with a good prompt, parse the JSON, insert." Quality means prompt wording. Retries mean `try { } catch { retry }`.

**Senior:** treats the LLM as an **unreliable, non-deterministic, expensive upstream** and puts engineering around it:

- **Structure at the boundary.** Constrained decoding (`output_config.format = zodOutputFormat(generatedBatch)` for Anthropic, `responseSchema` for Gemini), then *re-validation* with the same Zod schema, because a schema-shaped response can still break cross-field rules like "blank count equals answer count" (`cards/schema.ts:61-73`).
- **Two kinds of retry, kept apart.** Transport retries (429, 5xx, network) use backoff (`withBackoff` in `providers.ts`). Validation retries happen once, with the Zod issues appended, then the batch is dropped (plan §Generate). Retrying invalid output forever burns money. Retrying transient errors zero times throws away work.
- **Refusal is a result, not an exception.** The provider checks `stop_reason === "refusal"` and returns a failed result.
- **Verification is independent of generation.** A separate reviewer with a conservative scoring rule (min of sub-scores). A *rewrite* from the reviewer is re-validated, and if it's invalid, the original card is kept with its score (`applyVerdict`).
- **Correlated errors.** If the reviewer falls back to Opus (`fallbacks: [{ model: "claude-opus-5" }]`), or you pass `--reviewer opus`, Opus reviews Opus's own cards. Models are least able to catch their own blind spots. The provenance columns let you measure this later: Again-rate by `(generator_model, reviewer_model)` pair.
- **Everything leaves a trail.** Artefacts are committed under `content/generated/<lesson>/` ("they are the provenance trail"). `rejected.json` is kept "for audit". You can answer "why is this card here?" months later.
- **Deterministic mode.** `--mock` / `RECALL_LLM_MOCK=1` makes the whole pipeline runnable in CI with no keys. Without it, none of the above could be tested.

## Decisions made here and why

- **Two generator vendors, independent sets.** This gives diversity of phrasing and coverage, and dedup precedence ("Opus first") settles collisions. Rejected: one model generating 2× the cards, which is cheaper but gives correlated gaps.
- **CHALLENGE: token-Jaccard, not embeddings** (plan §Dedup). It's deterministic, free and testable, and it works "at lesson scale (<100 prompts)". Embeddings were rejected for now because of cost, a new dependency, a non-deterministic threshold, and the fact that you can't unit test "semantic".
- **Human-in-the-loop by default.** `curate` writes `content/curation/<date>.json` + `.md`, and "Nothing is applied automatically" (§M3). The LLM proposes and a person applies with `--apply`.
- **The pipeline is CLI-only and never on Vercel**, which keeps keys and long jobs off the web tier.
- **Cost validation before scale.** The handoff's step 6 says to run one lesson with `--models opus` "to validate cost and quality before running whole tracks".

## How I'd break it

1. **Punctuation-only differences.** `normalizePrompt` strips everything except letters, numbers and whitespace (`dedup.ts:8`). I checked that "What does `a == b` do?" and "What does `a === b` do?" produce the same `promptHash`. For JS/TS content, the pipeline will drop legitimate cards as "exact duplicate", and `load` will silently skip them. Detect it by grepping `candidates.json` drop reasons for prompts containing operators.
2. **The Jaccard threshold is fragile on short prompts.** "When should you use useMemo in React?" vs "...useCallback in React?" scores **0.75**. That's kept at 0.8, but one extra shared word pushes it over and a distinct card is dropped. Conversely, a paraphrase with different words ("What does a 404 mean?" / "Which status code means Not Found?") scores near 0 and both are kept. Detect it: `findNearDuplicates` at 0.6 on each lesson for human review.
3. **The reviewer agrees with itself.** Fable is unavailable, the fallback runs Opus, and Opus-generated cards get 5/5. The `reviewer_model` column will show `claude-opus-5` against `generator_model = claude-opus-5`. Query for that pair before trusting scores.
4. **Truncation looks like invalid output.** A 15-card batch with long explanations hits `max_tokens: 16000`. The response ends early with `stop_reason: "max_tokens"`, has no structured output, and becomes an "invalid" attempt. The retry appends issues and makes the prompt *longer*. Detect it by logging `stop_reason` and `usage.output_tokens` per call, and treat `max_tokens` as "shrink the batch", not "retry".
5. **A plausible falsehood gets 5/5.** An LLM reviewer checks internal consistency, not truth. A wrong-but-confident card about Postgres isolation defaults can pass. The real backstop is the learner flagging it (`flagCard` with `wrong` pulls it from rotation) and `curate`. That's why `AUTHORING.md` requires executing runtime-behaviour snippets under Node 24 for human-authored cards.

## Exercises

1. ⭐ **Fix operator-blind hashing.** Before stripping punctuation, map common operators to tokens in `normalizePrompt` (`===` → ` op_strict_eq `, `==` → ` op_eq `, `=>`, `?.`, `??`, `&&`, `||`, `!==`, `!=`). Longest first. *Accept:* a new dedup test shows the `==`/`===` pair hashing differently, `pnpm test` stays green, and your journal explains why changing `promptHash` changes the identity of existing DB rows. Existing `prompt_hash` values must be recomputed in a migration script, or `seed` will reinsert duplicates.
2. ⭐⭐ **Eval set for the reviewer.** Build `content/evals/reviewer.json` with 20 cards whose correct verdict you know: 10 good, 5 subtly wrong, 5 bad MCQ distractors. Run `review` on it (real key, one time), and record precision/recall of "rejected or needs-polish" against your labels. *Accept:* the numbers are in your journal, and you've decided whether the ≥4 threshold holds.
3. ⭐⭐ **Cost and latency ledger.** Make each provider call append `{ model, lesson, input_tokens, output_tokens, stop_reason, ms }` to `content/generated/<lesson>/usage.jsonl`. *Accept:* after one real lesson run, a small script prints totals per model, and you can state the cost per accepted card from the logged token counts.
4. ⭐⭐⭐ **Self-review guard.** In the review stage, if the reviewer that actually answered (`response.model`) equals the card's `generatorModel`, cap the effective score at 3 (`needs-polish`). Pure logic in `verdict.ts` with a test. *Accept:* a test covers the fallback case, and your journal argues whether capping is better than re-routing to the other vendor.
5. ⭐ **Reproduce breaks 1 and 2 with Node alone.** *Goal:* measure the dedup weaknesses on `main` before you change anything. `src/lib/dedup.ts` imports only `node:crypto`. Write `scratch/dedup.test.mjs`:

   ```js
   import { test } from "node:test";
   import assert from "node:assert/strict";
   import { promptHash, tokenJaccard } from "../src/lib/dedup.ts";

   test("== and === prompts still hash the same (open debt)", () => {
     assert.equal(promptHash("What does `a == b` do?"), promptHash("What does `a === b` do?"));
   });
   test("useMemo vs useCallback prompts sit just under the 0.8 threshold", () => {
     assert.equal(tokenJaccard("When should you use useMemo in React?", "When should you use useCallback in React?"), 0.75);
   });
   ```

   **Check:** `node --experimental-strip-types --test scratch/dedup.test.mjs` reports `# pass 2` on `main` today. After exercise 1, flip the first assertion to `notEqual` and it must still pass. Before you do exercise 1 for real, read entry 12 item 1: changing the hash changes the identity of every stored row.

## Interview angle

- **"How do you get reliable structured output from an LLM?"** Constrain decoding with a JSON schema generated from the same Zod schema you validate with, then validate again for cross-field rules. Retry once with the validation errors, then drop and log. Treat refusals and `max_tokens` truncations as distinct outcomes with their own handling.
- **"How do you evaluate LLM-generated content?"** Independently of the generator: a different model or vendor as reviewer, conservative aggregation (the min of sub-scores), a labelled eval set to measure the reviewer itself, and production signals (flags, Again-rate by generator) feeding a curation loop. Provenance columns make every one of those queries possible.
- **"How do you test code that calls LLMs?"** Put providers behind an interface, add a deterministic mock provider that can also return malformed output, refusals and truncations, and test the pipeline end to end against an in-memory store. Real-API runs are a manual, budgeted step, not CI.
- **"Embeddings or lexical dedup?"** Lexical at small scale, because it's deterministic, free and testable. Its failure modes are known: synonyms slip through, and symbol-only differences collide. Embeddings become worth it when lessons grow past a few hundred prompts, and then the threshold should be calibrated on labelled pairs.
- **"How do you control cost?"** Log usage on every call, validate on one lesson before scaling, batch reviews (10 per call per plan), and keep generation offline in a CLI so a bug can't loop on a web request.

## Further reading

- Anthropic docs, "Structured outputs" and "Handling stop reasons" (docs.anthropic.com). Constrained decoding, `refusal` and `max_tokens`.
- Hamel Husain, "Your AI Product Needs Evals" (blog, 2024). Building the eval set in exercise 2.
- Zheng et al., "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena" (NeurIPS 2023). Documents self-preference bias in LLM judges.
- Broder, "On the resemblance and containment of documents" (1997). The foundation for Jaccard/shingling near-duplicate detection.
