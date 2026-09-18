# Kickoff prompt for the next orchestrator session

Paste the block below as the first message of the next session. It assumes the same protocol as the original kickoff (Fable orchestrates and reviews, subagents implement).

---

You are resuming work on **Recall**, a single-user spaced-repetition web app in this repo. Read, in order: `handoff/README.md`, `docs/PLAN-M1.md`, `docs/PLAN-M2-M4.md`, `README.md`. M1 is code-complete and committed (`676f189`); 769 seed cards across six tracks are committed under `content/seed/`. All local gates pass (`pnpm typecheck && pnpm lint && pnpm test && pnpm build`).

Protocol: Fable 5.1 plans, reviews and orchestrates; implementation goes to subagents (Opus by default, Fable when speed matters). Small conventional commits per feature with trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Vitest must pass and `next build` must pass before a feature is declared done. After each feature, prompt me for a 3-line `LEARNING.md` entry and name one design choice I should challenge. Do not ask me about things the plan docs already decide.

Do now, in this order:

1. If `.env.local` exists with a `DATABASE_URL`, run `pnpm db:migrate && pnpm seed` and fix anything the first real-DB run surfaces (`fix(m1): ...`). If it does not exist, skip and tell me.
2. Launch the **M2 pipeline** implementation agent with the prompt in the "M2 agent prompt" section below. Review its output, run all gates, commit `feat(m2): generation pipeline`.
3. In parallel with 2, launch the **meta-track** content agent and the **Anki export** agent (prompts below).
4. After 2 lands, launch the **curate CLI** agent (prompt below). Commit `feat(m3): curate CLI`.
5. Report what is deployed vs local, and what remains.

---

## M2 agent prompt

You are implementing milestone M2 (content generation pipeline) of "Recall" in `C:\Users\E\Desktop\fableopusrecall`. Read `docs/PLAN-M2-M4.md` §M2 first, then `docs/PLAN-M1.md` (JSON contract at the bottom), `src/lib/cards/schema.ts`, `src/lib/dedup.ts`, `src/lib/review-thresholds.ts`, `scripts/seed.ts`, `scripts/lib/*.ts`, and `src/db/schema.ts`. Follow the plan exactly. Do not commit; the orchestrator commits.

Deliverables:
- `src/lib/llm/schemas.ts`: Zod for `generationSpec` (spec file format in the plan), `generatedBatch` (`{ cards: Card[] }` reusing the card union from `src/lib/cards/schema.ts` minus provenance), `reviewVerdict` (per-card `{ index, correctness, clarity, distractors|null, overall, notes, rewritten? }`).
- `src/lib/llm/prompts.ts`: pure builders `buildGenerationPrompt(spec, lesson, existingPrompts)` and `buildReviewPrompt(cards)`. Both must embed the card rules, the type/difficulty mix, and (for generation) every existing prompt to avoid.
- `src/lib/llm/providers.ts`: `anthropicGenerate`, `geminiGenerate`, `anthropicReview`, and a deterministic `mockProvider` used when `RECALL_LLM_MOCK=1` or `--mock`.
  - Anthropic: `@anthropic-ai/sdk`, `client.messages.parse` with `output_config: { format: zodOutputFormat(schema) }` from `@anthropic-ai/sdk/helpers/zod`, model `claude-opus-5`, `max_tokens: 16000`, thinking left at default (adaptive). Check the installed SDK version's types before writing; if `zodOutputFormat` requires Zod 4, upgrade `zod` and fix the fallout rather than adding a second schema library.
  - Reviewer: `claude-fable-5-1` with server-side fallback (`client.beta.messages.create`, `betas: ["server-side-fallback-2026-06-01"]`, `fallbacks: [{ model: "claude-opus-5" }]`) and `output_config.format`; parse the text block with the Zod schema yourself if `beta.messages.parse` does not exist in the installed SDK. Check `stop_reason === "refusal"` and treat it as a failed batch. `--reviewer opus` forces `claude-opus-5` on the non-beta path.
  - Gemini: `@google/genai`, `responseMimeType: "application/json"` + `responseSchema` derived from the same Zod schema; model from `GEMINI_MODEL` env, default `gemini-2.5-pro`.
  - Invalid or unparseable output: retry once with the Zod error appended to the prompt, then drop that model's batch and log it.
- `scripts/generate.ts`, `scripts/dedup.ts`, `scripts/review.ts`, `scripts/load.ts`, `scripts/pipeline.ts` with the flags in the plan. Artefacts under `content/generated/<lesson-slug>/` exactly as named in the plan. `load` uses the same upsert/skip logic as `scripts/seed.ts` (extract shared code into `scripts/lib/content.ts`, which already exists) and writes `generator_model`, `reviewer_model`, `review_score`, and the `needs-polish` tag from `statusForScore`.
- `content/specs/<track-slug>.json` for all six tracks, listing every existing lesson with `target: 15` and a one-line `focus`.
- Tests: `tests/prompts.test.ts`, `tests/review-verdict.test.ts`, `tests/pipeline.mock.test.ts` (full mock run against an in-memory stub of the DB layer), plus extend `tests/dedup.test.ts` for cross-set dedup. Extend `tests/content.test.ts` or add a test that validates every `content/specs/*.json`.
- package.json scripts: `generate`, `review`, `load`, `pipeline`. `.env.example` gains `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `GEMINI_MODEL`, `RECALL_LLM_MOCK`. README gains a "Content pipeline" section with a worked example for one lesson.

Quality bar: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` all pass; `pnpm pipeline --spec content/specs/web-http-apis.json --lesson status-codes --mock --dry-run` runs end to end without keys or a database. Final report: files, SDK versions and any API quirks, deviations from the plan and why, exact final output of the gates.

---

## Meta-track agent prompt

Author `content/seed/7-recall-meta__*.json` seed files for a track `recall-meta`, title "Recall (this codebase)", sortOrder 7, description "How this app itself works: architecture, data model, scheduling, auth and the content pipeline." Read `docs/PLAN-M1.md`, `docs/PLAN-M2-M4.md`, `src/db/schema.ts`, `src/lib/fsrs.ts`, `src/lib/session.ts`, `src/lib/xp.ts`, `src/lib/streak.ts`, `src/middleware.ts`, `src/lib/actions/review.ts`, and one existing seed file for style. Lessons (12–14 cards each, same JSON contract and validator rules as the other tracks): module `architecture` → `stack-and-layout`, `auth-gate`; module `data` → `data-model`, `fsrs-states-and-scheduling`; module `progression` → `xp-and-streaks`; module `pipeline` → `generation-pipeline`, `review-and-curation`. Every card must be true of the code as it exists in the repo (cite file paths in explanations where useful). Run the validator snippet from the other content prompts (filter on files starting with `7-`) and `pnpm test` before reporting.

---

## Anki export agent prompt

Implement `scripts/export-anki.ts` and `pnpm export:anki` per `docs/PLAN-M2-M4.md` §M4: tab-separated `exports/recall-<YYYY-MM-DD>.txt` with columns front, back, tags; MCQ front renders the lettered choices and back states the letter plus explanation; cloze renders `____` blanks as `{{c1::answer}}`, `{{c2::…}}` in order using the ` | ` answer parts; tabs and newlines inside fields escaped per Anki's import rules (wrap in quotes, double internal quotes, `<br>` for newlines). Pure formatting in `src/lib/anki.ts` with `tests/anki-export.test.ts`. The script reads active cards from the DB; add `--from-seed` to export straight from `content/seed/*.json` with no database so the script is testable here. Add `exports/` to `.gitignore`.

---

## Curate agent prompt

Implement `scripts/curate.ts` per `docs/PLAN-M2-M4.md` §M3, reusing `src/lib/llm/providers.ts` from M2 (reviewer model with fallback, `--mock` support). Selection queries in `src/lib/queries/curation.ts`: unresolved `card_flags`; cards with ≥4 reviews and Again-rate ≥ 0.5; cards in Review state with stability < 3 after ≥6 reps. Batches of 8 to the reviewer with card, flags/notes, stats, sibling prompts. Verdicts `fix|merge|retire|keep` with rationale. Write `content/curation/<YYYY-MM-DD>.json` and `.md`. `pnpm curate --apply <file>` applies in a `db.batch`, marks flags resolved, keeps `card_states` rows for fixed cards. Pure verdict-to-actions logic in `src/lib/curation.ts` with `tests/curation.test.ts`.
