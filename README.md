# Recall

A single-user spaced-repetition web app for engineering knowledge. Cards (basic, multiple choice, cloze) are grouped into tracks → modules → lessons, scheduled with [FSRS](https://github.com/open-spaced-repetition/ts-fsrs), and reviewed in a keyboard-driven daily session with XP, levels and streaks.

Stack: Next.js 15 (App Router, server actions only), TypeScript, Tailwind v4, Drizzle ORM on Neon Postgres (HTTP driver), ts-fsrs, Zod, Vitest.

## Local setup

```bash
pnpm install
cp .env.example .env.local        # fill in DATABASE_URL, RECALL_SECRET, RECALL_TIMEZONE
pnpm db:migrate                   # applies src/db/migrations to the database
pnpm seed                         # loads content/seed/*.json (idempotent)
pnpm dev                          # http://localhost:3000 -> /login
```

`pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm build` all run without a database.

## Neon + Vercel deploy

1. Create a Neon project (https://console.neon.tech) and copy the connection string.
2. Apply migrations and seed from your machine:
   ```bash
   DATABASE_URL="postgresql://..." pnpm db:migrate
   DATABASE_URL="postgresql://..." pnpm seed
   ```
3. Deploy:
   ```bash
   pnpm dlx vercel link
   pnpm dlx vercel env add DATABASE_URL production
   pnpm dlx vercel env add RECALL_SECRET production
   pnpm dlx vercel env add RECALL_TIMEZONE production
   pnpm dlx vercel deploy --prod
   ```
4. Open the deployment, enter `RECALL_SECRET` at `/login`.

Rotating `RECALL_SECRET` invalidates every session cookie (the cookie is an HMAC of a constant keyed by the secret; see `docs/PLAN-M1.md` §3).

## Scripts

| Script                 | What it does                                                                 |
| ---------------------- | ---------------------------------------------------------------------------- |
| `pnpm dev`             | Next.js dev server                                                           |
| `pnpm build` / `start` | Production build / serve                                                     |
| `pnpm typecheck`       | `tsc --noEmit` over app, scripts and tests                                   |
| `pnpm lint`            | ESLint (next/core-web-vitals + typescript)                                   |
| `pnpm test`            | Vitest: pure logic + validates every `content/seed/*.json`                   |
| `pnpm db:generate`     | `drizzle-kit generate` – new migration from `src/db/schema.ts`               |
| `pnpm db:migrate`      | Apply committed migrations (`scripts/migrate.ts`)                            |
| `pnpm db:studio`       | Drizzle Studio                                                               |
| `pnpm seed`            | Validate + upsert seed content; skips cards already present (idempotent)     |
| `pnpm pipeline` / `generate` / `dedup` / `review` / `load` | M2 content pipeline (see [Content pipeline](#content-pipeline)) |
| `pnpm curate [--apply <file>]` | M3 curation of flagged / failing cards (see [Curation](#curation))   |
| `pnpm export:anki [--from-seed] [--out <path>] [--status active\|all]` | Anki plain-text export to `exports/recall-<date>.txt` (see below) |
| `pnpm reset-progress --yes` | Delete review logs, reset all cards to New, zero XP/streak (keeps content) |
| `pnpm tsx scripts/validate-content.ts` | Validate seed files without a database                          |

## Anki export

`pnpm export:anki` writes active cards from the database (`--status all` includes flagged/retired; `--from-seed` reads `content/seed/*.json` with no database) to `exports/recall-<YYYY-MM-DD>.txt` in Anki's tab-separated format (front, back, tags; HTML on). Every note is tagged `recall::<track>::<module>::<lesson>`. Import basic/MCQ rows with the **Basic** note type; cloze rows carry `{{c1::…}}` markup in the front field and must be imported with the **Cloze** note type.

## Content pipeline

M2 generates new cards for a lesson with two independent generators, removes duplicates, has an AI reviewer score every card, and loads the survivors (design: `docs/PLAN-M2-M4.md` §M2). It runs locally only and needs `ANTHROPIC_API_KEY` and `GOOGLE_API_KEY` in `.env.local` (plus `DATABASE_URL` for the load step).

| Stage | Command | Reads → writes (`content/generated/<lesson-slug>/`) |
| --- | --- | --- |
| generate | `pnpm generate --spec <spec> [--lesson <slug>] [--models opus,gemini] [--mock]` | spec + existing prompts → `<model>.raw.json` per model (`opus` = `claude-opus-5`, `gemini` = `$GEMINI_MODEL`) |
| dedup | `pnpm dedup --lesson <slug> [--models opus,gemini] [--mock]` | raw files + existing prompts → `candidates.json` (exact hash, then token Jaccard ≥ 0.8; earlier model in `--models` wins) |
| review | `pnpm review --lesson <slug> [--reviewer fable\|opus] [--mock]` | `candidates.json` → `reviewed.json` (score ≥ 3) + `rejected.json` (score ≤ 2), batches of 10 |
| load | `pnpm load --lesson <slug> [--dry-run] [--mock]` | `reviewed.json` → DB (skips prompt_hash collisions), prints the summary table |
| all four | `pnpm pipeline --spec <spec> [--lesson <slug>] [--models …] [--reviewer …] [--mock] [--dry-run]` | whole spec, or one lesson |

Specs live in `content/specs/<track-slug>.json` (one per track: target count, type/difficulty mix and a focus line per lesson). "Existing prompts" are the lesson's cards in the database when `DATABASE_URL` is set, plus its `content/seed` file, plus cards accepted by an earlier run (`reviewed.json`); they are sent to the generators as an avoid-list and used again by dedup.

Review scores: the reviewer (`claude-fable-5-1`, server-side fallback to `claude-opus-5`; `--reviewer opus` forces Opus) returns correctness / clarity / distractors / overall per card. The loader uses `min(overall, correctness, clarity, distractors ?? 5)`: 4–5 loads as active, 3 loads with the `needs-polish` tag, 1–2 goes to `rejected.json`. A reviewer rewrite replaces the card only if it passes the card schema. Rows record `generator_model`, `reviewer_model` (the model that actually answered) and `review_score`.

Worked example, one lesson:

```bash
# 1. Rehearse with the deterministic mock provider: no keys, no database, nothing committed
pnpm pipeline --spec content/specs/web-http-apis.json --lesson status-codes --mock --dry-run

# 2. Real run, stage by stage, so each artefact can be inspected before spending more tokens
pnpm generate --spec content/specs/web-http-apis.json --lesson status-codes --models opus
pnpm dedup    --lesson status-codes --models opus
pnpm review   --lesson status-codes                  # Fable 5.1, falls back to Opus 5
pnpm load     --lesson status-codes --dry-run        # summary table, database untouched
pnpm load     --lesson status-codes                  # insert
git add content/generated/status-codes && git commit -m "content: generated status-codes"
```

Artefacts (committed: they are the provenance trail). Each file starts with a `meta` block holding timestamps, the models involved and a snapshot of the lesson's spec.

```
content/generated/status-codes/
  opus.raw.json      # the Opus set as generated (post-Zod), or ok:false + error if the batch was dropped
  gemini.raw.json    # the Gemini set
  candidates.json    # survivors of cross-model + existing-prompt dedup, plus what was dropped and why
  reviewed.json      # score >= 3: final card, score, verdict, original card if rewritten; unreviewed cards of failed batches
  rejected.json      # score <= 2, kept for audit
```

Mock runs (`--mock` or `RECALL_LLM_MOCK=1`) write to `content/generated/_mock/<lesson-slug>/` instead, which is gitignored, so fake cards never reach the repo; pass `--mock` to each stage when running them separately. Invalid model output is retried once with the Zod issues appended, then that model's batch is dropped; 429/5xx/connection errors get three attempts with exponential backoff.

## Curation

`pnpm curate` finds problem cards and asks the reviewer model what to do with them (design: `docs/PLAN-M2-M4.md` §M3). It selects cards with (a) an unresolved flag, (b) ≥4 reviews and an Again rate ≥ 0.5, or (c) Review state with stability < 3 days after ≥6 reps (retired cards never), de-duplicated, flagged first. Batches of 8 go to the reviewer (`claude-fable-5-1` with fallback to `claude-opus-5`; `--reviewer opus` forces Opus) with the card, its flag reasons/notes, its stats and its lesson siblings' prompts. Each card gets `fix` (a full new card, re-validated with the card schema; an invalid one is downgraded to `keep` with a note), `merge` (retire it in favour of a named sibling), `retire` or `keep`, plus a one-line rationale.

```bash
pnpm curate [--limit N] [--reviewer fable|opus]     # writes content/curation/<YYYY-MM-DD>.json + .md; applies nothing
pnpm curate --apply content/curation/<date>.json --dry-run   # validate against the DB, print the plan
pnpm curate --apply content/curation/<date>.json             # apply in one db.batch
pnpm curate --mock --from-file tests/fixtures/curation-candidates.json   # no keys, no database
```

Read the `.md` report (and edit or delete actions in the `.json`) before applying. Apply runs in one transaction: `fix` rewrites the content columns and `prompt_hash` but never `card_states`, so learning progress survives a rewrite (skipped with a warning if the new prompt collides with another card in the lesson); `merge`/`retire` set `status = 'retired'`; fixed or kept cards that a "wrong" flag had pulled go back to `active`; every touched card's open flags get `resolved_at`. Stale actions (card gone, moved or already retired) are skipped with a warning. `--from-file` feeds candidates directly (format: `candidatesFileSchema` in `src/lib/curation.ts`); mock runs write to the gitignored `content/curation/_mock/`.

## Layout

```
src/app/            login page + (app) group: dashboard, review, tracks, stats, settings
src/middleware.ts   secret gate (edge, Web Crypto HMAC cookie)
src/db/             Drizzle schema, lazy neon-http client, committed migrations
src/lib/            pure logic (fsrs wrapper, session queue, xp, streak, dates, dedup, card Zod schema)
src/lib/llm/        M2 pipeline: Zod contracts, prompt builders, providers (Anthropic, Gemini, mock)
src/lib/actions/    server actions (auth, review, flag, settings)
src/lib/queries/    server-side loaders for each page
src/components/     review session UI (client)
scripts/            tsx CLIs: migrate, seed, reset-progress, validate-content, M2 pipeline (generate, dedup, review, load, pipeline)
content/seed/       hand-checked seed cards (JSON contract in docs/PLAN-M1.md)
content/specs/      generation specs, one per track (M2)
content/generated/  pipeline artefacts per lesson (M2; _mock/ is gitignored)
tests/              Vitest, pure logic only
```

Design decisions and the roadmap live in `docs/PLAN-M1.md` and `docs/PLAN-M2-M4.md`.

## Review session keys

- `Space` / `Enter`: reveal (cloze: `Enter` in the textarea reveals, `Shift+Enter` newline)
- `A`–`D` or `1`–`4` before reveal: pick an MCQ choice
- `1`–`4` after reveal: Again / Hard / Good / Easy
- `F`: flag the card (never leaves the session)
