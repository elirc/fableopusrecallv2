# Handoff — Recall (updated 2026-09-24)

Read this first, then `docs/PLAN-M1.md`, `docs/PLAN-M2-M4.md`, `docs/PLAN-UI.md`, `docs/PLAN-REFACTOR.md`. Those are the approved design; do not relitigate them. Protocol: Fable plans, reviews and orchestrates; Opus subagents implement in parallel with disjoint file sets or worktrees; all four gates pass before any merge.

## Where things stand

| Area | Status |
|---|---|
| M1 skeleton (auth gate, schema, FSRS review loop) | Done, hardened by the refactor. **Never run against a real Postgres or deployed.** |
| M2 generation pipeline | Done. Mock provider runs end to end. **No live Anthropic/Gemini call made yet.** |
| M3 progression + feedback | XP, levels, streak with weekly freeze, dashboard, in-session flagging, card curation UI at `/cards` done. **`curate` CLI not started.** |
| M4 scale + polish | Tracks 1–6 plus a meta-track about this codebase. Stats heatmap and forecast, theme toggle, PWA manifest, Anki export, settings, keyboard shortcuts done. |
| Adversarial review | Opus and Fable reviewed M1 independently (`docs/reviews/`). Every high and medium finding is fixed in R1–R3. |
| Upskilling journal | `upskilling/`: 13 entries and 51 exercises, junior to senior, grounded in this code. |

### Verification on `main` at handoff

```
pnpm typecheck  -> exit 0
pnpm lint       -> no warnings or errors
pnpm test       -> 24 files, 415 tests passed
pnpm build      -> exit 0 with DATABASE_URL unset
```

### Content

98 lessons and 1,368 cards across seven tracks (web/HTTP, databases, JS/TS, Node, React/Next, engineering fundamentals, and the Recall meta-track). Every file passes the Zod schema in `tests/content.test.ts`. Rules for new content are in `content/AUTHORING.md`.

## What the human must do next

1. Create a Neon project and put `DATABASE_URL`, `RECALL_SECRET` and `RECALL_TIMEZONE` in `.env.local`.
2. Run `pnpm db:migrate`, then `pnpm seed --dry-run`, then `pnpm seed`, then `pnpm dev`. This is the first real-database run of the migration SQL, the seed CTE insert, and the orphan backfill. Expect small bugs here.
3. Link Vercel and deploy. The steps are in `README.md`.
4. Add `ANTHROPIC_API_KEY` and `GOOGLE_API_KEY`, then run the pipeline on one lesson with `--models opus` before any whole track.
5. Write `LEARNING.md` entries. The upskilling entries make good prompts.

## Known gaps

- **`curate` CLI** is designed in `docs/PLAN-M2-M4.md` §M3 but not built. The agent prompt is in `handoff/NEXT-AGENT-PROMPT.md`.
- **MCQ content cues:** the lint reports 157 MCQs whose correct choice is much longer than the distractors. Shuffling now hides the position cue, but the length cue remains. A content pass or the curate CLI should fix these.
- **Seed identity:** a card's identity is its prompt hash, so rewording a prompt retires the old card and inserts a new one when you pass `--retire-missing`. A stable per-card `key` field would fix this.
- **Small follow-ups** left by the refactor agents:
  - `gradeCard` and `loadSession` still use the old FSRS wrapper signatures. Switch them to one scheduler per request so the maximum-interval setting takes effect. Until then the default of 365 days applies.
  - `stats.ts` should use the shared predicates in `src/lib/queries/predicates.ts`.
  - The dashboard, tracks and stats pages should adopt the shared `Bar` in `src/components/ui/Bar.tsx`.
  - `/cards/[id]` should pass `shuffleSeed` to `CardBody`.
  - `intervalLabel` in `fsrs.ts` should reuse `formatInterval`.
  - Once migration 0001 is applied everywhere, drop the check-before-insert in `flagCard`.
- **Light theme:** some older buttons get white-on-white on hover in light mode. This was noted by the theme agent.
- `next lint` is deprecated in Next 15.5. Migrate to the ESLint CLI when convenient.

## Conventions

- The Zod card schema in `src/lib/cards/schema.ts` is the one contract for seed files, pipeline output and DB rows.
- Pure logic lives in `src/lib/*` with no DB imports. DB access happens only in `src/lib/queries`, `src/lib/actions` and `scripts`.
- Commits follow Conventional Commits, one feature each, with the attribution trailer the session specifies.
- After each feature, prompt the human for a `LEARNING.md` entry and name one design choice to challenge.
