# Recall — M1 plan (decided by Fable 5.1, implemented by Opus agents)

> **Status note (2026-10-06, frozen plan record):** Implemented in `676f189`, then hardened by the refactor in `docs/PLAN-REFACTOR.md` (merges `2bac680`, `5ff729a`, `0b60b1b`). Per `handoff/README.md`, it has still never run against a real Postgres or been deployed. Read this as the original design, not a description of `main`.

Status: approved under the autonomy mandate ("use your best judgement, don't ask"). Items marked **CHALLENGE** are the ones you should push back on.

## 1. Repo layout

```
src/
  middleware.ts                 # secret gate (edge runtime)
  app/
    login/page.tsx              # secret form -> server action sets cookie
    (app)/layout.tsx            # nav shell, only reachable when cookie valid
    (app)/page.tsx              # dashboard: streak, XP, due count, per-track bars
    (app)/review/page.tsx       # daily session (due -> new)
    (app)/tracks/page.tsx       # browse tracks/modules/lessons
    (app)/settings/page.tsx     # new-cards-per-day, retention, timezone
    (app)/stats/page.tsx        # M4, stub in M1
  db/
    schema.ts                   # Drizzle schema (single source of truth)
    index.ts                    # neon-http drizzle client
    migrations/                 # drizzle-kit generated SQL, committed
  lib/
    cards/schema.ts             # Zod card schemas (shared by app + CLI)
    fsrs.ts                     # ts-fsrs wrapper: toFsrsCard / fromFsrsCard / grade()
    session.ts                  # buildQueue(due, new, cap, introducedToday)
    xp.ts                       # xpForReview(rating, difficulty), levelForXp(xp)
    streak.ts                   # applyActivity(stats, today, weekKey)
    dedup.ts                    # normalize + similarity (M2, pure)
    review-thresholds.ts        # score -> status (M2, pure)
    dates.ts                    # local-day helpers with IANA tz
    actions/                    # server actions: auth, review, flag, settings
scripts/                        # tsx CLIs: seed, generate, review, load, curate
content/seed/*.json             # hand-checked seed cards
content/specs/*.json            # generation specs (M2)
tests/*.test.ts                 # Vitest, pure-logic only
```

## 2. Drizzle schema

- `tracks(id, slug uq, title, description, sort_order)`
- `modules(id, track_id fk, slug, title, sort_order)` uq(track_id, slug)
- `lessons(id, module_id fk, slug, title, sort_order)` uq(module_id, slug)
- `cards(id, lesson_id fk, type enum[basic|mcq|cloze], prompt, answer, explanation, payload jsonb, tags text[], difficulty int 1–3, generator_model, reviewer_model, review_score int?, status enum[active|flagged|retired], prompt_hash (dedup), created_at, updated_at)`
- `card_states(card_id pk fk, due, stability real, difficulty real, elapsed_days int, scheduled_days int, reps int, lapses int, state int 0–3, last_review?)` — **exactly the ts-fsrs `Card` shape**. Every card gets a row on insert (`createEmptyCard`). Separate table so content can be re-loaded/curated without touching learning state.
- `review_logs(id, card_id fk, rating 1–4, state, due, stability, difficulty, elapsed_days, last_elapsed_days, scheduled_days, review timestamptz, duration_ms?, xp_earned int)` — ts-fsrs `ReviewLog` shape + our extras; enough for `FSRS.reschedule` and future parameter optimization.
- `settings(key pk text, value jsonb)` — `new_cards_per_day` (20), `desired_retention` (0.9), `timezone`.
- `user_stats(id=1, xp, current_streak, longest_streak, last_activity_date date, freeze_week text?)` — M3 table, created now so XP needs no migration later.
- `card_flags(id, card_id, reason enum[wrong|unclear|too_easy|duplicate], note, created_at, resolved_at)` — M3.

**ts-fsrs needs persisted:** `due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review`. Nothing else; scheduler params (retention, maximum interval) come from settings at runtime.

## 3. Secret gate

- `RECALL_SECRET` env. Login page posts secret to a server action: constant-time compare, then set cookie `recall_session = HMAC-SHA256(RECALL_SECRET, "recall-session-v1")` hex, httpOnly, secure, sameSite=lax, 30 days.
- `middleware.ts` (edge, Web Crypto) recomputes the HMAC and compares; mismatch → redirect `/login?next=`. Matcher excludes `/login`, `/_next`, `/favicon.ico`, static assets.
- Failure modes: (a) secret rotation logs you out everywhere (feature); (b) cookie theft = full access until rotation — acceptable single-user; (c) no brute-force limit on login → add 500 ms sleep + only accept POST; (d) missing env in prod → middleware fails closed (500, not open); (e) middleware runs on edge so no Node `crypto` — must use `crypto.subtle`.

## 4. Review session flow

1. `GET /review` (server component) → `loadSession()`:
   - `due` = cards join card_states where status=active, state≠New, due ≤ now, ordered by due asc.
   - `introducedToday` = count review_logs where state=New(0) and review ∈ today (user tz).
   - `newCards` = cards with state=New, status=active, ordered by lesson/track order then id, limit `max(0, cap − introducedToday)`.
   - `buildQueue()` (pure, tested) concatenates due then new.
2. Client `ReviewSession` shows card by type; reveal → 4 grade buttons (keys 1–4). Client calls server action `gradeCard(cardId, rating, durationMs)`.
3. `gradeCard`: load state → `fsrs.repeat(card, now)[rating]` → in one transaction: update card_states, insert review_log, then `applyProgression({rating, difficulty, now})` which updates `user_stats` (XP + streak). In M1 this hook exists and is live (M3 delivered early since it is pure logic + one table).
4. Response returns next scheduling preview so UI can show "next in 3d" on buttons (`fsrs.repeat` previews computed server-side at load time).

## 5. Vitest list (M1)

- `fsrs.test.ts`: empty card → Good yields Learning state; Again increments lapses only after Review; round-trip DB row ↔ ts-fsrs Card preserves fields; due preview ordering Again<Hard<Good<Easy.
- `session.test.ts`: due before new; cap enforced; cap minus introducedToday; cap 0 → no new; due cards not capped.
- `xp.test.ts`: grade scaling, difficulty scaling, integer output, level monotonic and boundaries.
- `streak.test.ts`: same day no-op; consecutive day +1; gap with freeze available uses freeze; gap without freeze resets; freeze resets weekly; longest updated.
- `card-schema.test.ts`: valid basic/mcq/cloze; mcq needs 4 unique choices and valid index; cloze needs blank marker; difficulty bounds; tags trimmed.
- `dedup.test.ts` + `review-thresholds.test.ts` (M2 pure logic, written now).
- `dates.test.ts`: local day in tz across midnight UTC.

## 6. Manual vs automated

You do: create Neon project → copy `DATABASE_URL`; `vercel link` + set `DATABASE_URL`, `RECALL_SECRET`, `RECALL_TIMEZONE`; for M2 set `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`. Run `pnpm db:migrate` then `pnpm seed`.
Agents do: everything else, including migrations SQL, seed content, README, tests, `next build` passing locally.

## 7. CHALLENGE these

- **CHALLENGE 1:** `card_states` as a separate 1:1 table instead of columns on `cards`. Cost: one join on every session load. Benefit: curation can replace card content in place without touching scheduling; export/import of learning state is trivial. Why not just columns?
- **CHALLENGE 2:** HMAC-of-constant cookie instead of a random session id stored in DB. Cost: cannot revoke one device, only rotate the secret. Benefit: middleware needs no DB call on edge. Why not a sessions table?
- **CHALLENGE 3 (content format):** MCQ stores `choices[]` + `answerIndex` in `payload`, and copies the correct choice text into `answer` so all card types share one `answer` column for search/curation. Denormalised on purpose.

## Seed content JSON format (shared contract for agents)

```jsonc
{
  "track": { "slug": "javascript-typescript", "title": "JavaScript & TypeScript", "description": "...", "sortOrder": 3 },
  "module": { "slug": "closures-scope", "title": "Closures & scope", "sortOrder": 1 },
  "lesson": { "slug": "closures", "title": "Closures", "sortOrder": 1 },
  "cards": [
    { "type": "basic", "prompt": "...", "answer": "...", "explanation": "...", "tags": ["closures"], "difficulty": 1 },
    { "type": "mcq", "prompt": "...", "choices": ["A","B","C","D"], "answerIndex": 2, "explanation": "...", "tags": [], "difficulty": 2 },
    { "type": "cloze", "prompt": "Fill in the blank(s).", "code": "const add = (a) => (b) => ____;", "language": "js", "answer": "a + b", "explanation": "...", "tags": [], "difficulty": 2 }
  ]
}
```

Blank marker in cloze code is exactly `____` (4 underscores); multiple blanks allowed, `answer` lists them in order separated by ` | `.
Optional per-card provenance fields (set by the pipeline, defaulted by the seed loader): `generatorModel` (default `"human-seed"`), `reviewerModel`, `reviewScore`.
