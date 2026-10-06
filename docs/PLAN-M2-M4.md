# Recall — M2–M4 plan (decided by Fable 5.1, implemented by Opus agents)

> **Status note (2026-10-06, frozen plan record):** M2 landed in `4e5cc5b`, the M3 `curate` CLI in `777f0b9`. No live Anthropic or Gemini call has been made yet, and `content/generated/` and `content/curation/` don't exist in the repo yet (`handoff/README.md`, "Known gaps").

Builds on docs/PLAN-M1.md. Same rule: decisions here are final unless marked **CHALLENGE**.

## M2 — Generation pipeline (CLI only)

### Files
```
content/specs/<track-slug>.json        # one spec per track: lessons with targets
content/generated/<lesson-slug>/       # pipeline artefacts, committed (they are the provenance trail)
  <model>.raw.json                     # each generator's full independent set (post-Zod)
  candidates.json                      # after cross-model + DB dedup
  reviewed.json                        # after AI review: score, verdict, rewritten card
  rejected.json                        # score <= 2, kept for audit
scripts/
  generate.ts   # --spec <file> [--lesson <slug>] [--models opus,gemini] [--mock]
  dedup.ts      # --lesson <slug>   (pure lib in src/lib/dedup.ts)
  review.ts     # --lesson <slug> [--reviewer fable|opus] [--mock]
  load.ts       # --lesson <slug> [--dry-run]
  pipeline.ts   # generate -> dedup -> review -> load for a whole spec
src/lib/llm/
  providers.ts  # anthropicGenerate(), geminiGenerate(), reviewCards(); a MOCK provider when RECALL_LLM_MOCK=1
  prompts.ts    # system + user prompt builders (pure, tested for including dedup list + mix)
  schemas.ts    # Zod: generationSpec, generatedBatch, reviewVerdict
```

### Spec format
```jsonc
{
  "track": { "slug": "web-http-apis", "title": "Web, HTTP & APIs", "description": "...", "sortOrder": 1 },
  "lessons": [
    { "module": { "slug": "http-fundamentals", "title": "HTTP fundamentals", "sortOrder": 1 },
      "lesson": { "slug": "status-codes", "title": "Status codes", "sortOrder": 2 },
      "target": 15,
      "typeMix": { "basic": 0.5, "mcq": 0.3, "cloze": 0.2 },
      "difficultyMix": { "1": 0.4, "2": 0.4, "3": 0.2 },
      "focus": "free-text guidance for the generator (topics to cover / avoid)" }
  ]
}
```

### Generate
- Each configured model produces its own full set for a lesson, independently.
- Anthropic: `client.messages.parse` with `output_config.format = zodOutputFormat(generatedBatch)`, model `claude-opus-5`, `thinking: { type: "adaptive" }`, `max_tokens: 16000`. Invalid/unparseable → retry once with the Zod error appended → drop.
- Gemini: `@google/genai`, `responseMimeType: "application/json"` + `responseSchema` derived from the same Zod schema (`z.toJSONSchema`), model `gemini-2.5-pro` (configurable via `GEMINI_MODEL`). Same retry rule.
- Prompt includes: lesson context, target count, type/difficulty mix, the exact card rules (from the Zod schema docs), and the list of **existing prompts** for that lesson (from DB + other generated files) to avoid.
- `--mock` / `RECALL_LLM_MOCK=1` uses a deterministic fake provider so the whole pipeline can run in CI with no keys.

### Dedup
- Key = `normalizePrompt` (lowercase, strip punctuation, collapse whitespace). Exact-hash collapse first, then token-Jaccard ≥ 0.8 (`findNearDuplicates`). When two collide keep the one from the earlier model in `--models` order (Opus first). Compare against existing DB prompts for the same lesson as well; drop those.
- **CHALLENGE:** Jaccard on tokens, not embeddings. Cheaper, deterministic, testable, good enough at lesson scale (<100 prompts). Revisit if a lesson exceeds ~200 prompts.

### Review
- Reviewer = `claude-fable-5-1` with server-side fallback (`betas: ["server-side-fallback-2026-06-01"]`, `fallbacks: [{ model: "claude-opus-5" }]`) via `client.beta.messages.parse`; `--reviewer opus` forces `claude-opus-5`.
- Batches of 10 cards. Output per card: `{ index, correctness 1–5, clarity 1–5, distractors 1–5 | null (non-mcq), overall 1–5, notes, rewritten?: Card }`. `overall` is the reviewer's own judgement but the loader recomputes `min(correctness, clarity, distractors ?? 5)` and uses the **lower** of the two.
- Rewritten cards are re-validated with the Zod card schema; if invalid, fall back to the original card with the original score.
- `statusForScore` (M1 lib): ≥4 active; 3 active + `needs-polish` tag; ≤2 rejected.

### Load
- Upsert track/module/lesson, insert cards with `generator_model`, `reviewer_model`, `review_score`, `prompt_hash`; skip on hash collision within the lesson; create empty `card_states`. Prints a summary table (per model: generated / deduped / active / polish / rejected).

## M3 — Progression + feedback

XP, streak, dashboard and in-app flagging are already delivered in M1 (see PLAN-M1 §4). Remaining:

### `scripts/curate.ts`
- Collects: (a) unresolved `card_flags` with their card; (b) cards with ≥4 reviews and Again-rate ≥ 0.5; (c) cards in Review state with stability < 3 days after ≥6 reps. De-duplicate the set.
- Sends batches of 8 to the reviewer model with the card, its flag reasons/notes, its stats, and the sibling prompts in the lesson. Verdict per card: `fix` (new card content), `merge` (retire this, keep sibling id), `retire`, `keep`, plus a one-line rationale.
- Writes `content/curation/<YYYY-MM-DD>.json` (actions) and `.md` (human report). Nothing is applied automatically.
- `pnpm curate --apply content/curation/<date>.json` applies actions in a transaction, marks flags resolved, bumps `updated_at`. Fixed cards keep their `card_states` row (learning progress survives a rewrite — this is why card_states is a separate table).

## M4 — Scale + polish

- Tracks 4–6 specs in `content/specs/` and hand-authored seed lessons in `content/seed/` (same format as tracks 1–3).
- Meta-track (`recall-meta`, sortOrder 7): cards about this codebase — architecture, data model, FSRS states, auth gate, pipeline stages. Authored from the code by an agent after M1–M3 land.
- Stats page, keyboard shortcuts, settings: delivered in M1.
- `scripts/export-anki.ts` → `exports/recall-<date>.txt` tab-separated (front, back, tags), MCQ rendered with lettered choices, cloze rendered with `{{c1::…}}` Anki syntax.

## Test additions
- `prompts.test.ts`: prompt builder includes every existing prompt in the avoid-list and the requested mix.
- `dedup.test.ts`: exact, near, and cross-set (DB vs generated) collapse; earlier-model precedence.
- `review-verdict.test.ts`: overall = min rule; invalid rewrite falls back; status mapping.
- `pipeline.mock.test.ts`: full generate→dedup→review→load in mock mode against an in-memory stub of the DB layer (no Postgres in tests).
- `anki-export.test.ts`: cloze `____` → `{{c1::}}`, tab escaping.
