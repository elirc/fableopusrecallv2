# App improvements plan (wave 2, decided by Fable 5.1)

> **Status note (2026-10-06, frozen plan record):** Sections A–C were merged as `67a78ee` (card browser), `a27a84b` (review session upgrades) and `0be03f1` (stats, theme, PWA).

Constraints: same stack, no schema migration required for any item below, no new runtime deps except where named. Each item is a separate branch/commit. All gates (`typecheck`, `lint`, `test`, `build`) must pass on the branch.

## A. Card browser + curation UI (`/cards`)
- Route `src/app/(app)/cards/page.tsx` with search (`?q=` matches prompt/answer, ILIKE), filters `?track=`, `?type=`, `?status=`, `?tag=`, `?flagged=1`, paginated 50/page via `?page=`.
- Row: type badge, prompt (truncated), lesson breadcrumb, status, difficulty, FSRS state + due, review count, Again-rate, flag count.
- Detail `src/app/(app)/cards/[id]/page.tsx`: full card, payload rendered like the review UI (reuse the card components in read-only mode), scheduling state, review history table (last 20 logs), open flags with notes.
- Actions in `src/lib/actions/cards.ts`: `updateCard` (prompt/answer/explanation/choices/answerIndex/code/language/tags/difficulty, validated with the card Zod schema; recompute `prompt_hash`; keep `card_states`), `setCardStatus` (active|flagged|retired), `resolveFlag(flagId)`, `resetCardProgress(cardId)` (empty state row + deletes its logs). Every action calls `assertAuthenticated`.
- Queries in `src/lib/queries/cards.ts`. Nav link "Cards" in `(app)/layout.tsx`.
- Tests: pure filter/pagination param parser (`src/lib/cards/filters.ts`, `tests/card-filters.test.ts`).

## B. Review session upgrades
- **Scoped sessions**: `/review?track=<slug>` and `/review?lesson=<slug>` restrict due and new cards to that scope (cap still applies globally). Tracks page gets "Study" links per track and lesson. `loadSession(scope)` in `src/lib/queries/session.ts`.
- **Undo last grade**: server action `undoLastReview(cardId, reviewLogId)` in `src/lib/actions/review.ts` using ts-fsrs `rollback(card, log)` (verify the API in node_modules/ts-fsrs), deletes the log, subtracts its XP from `user_stats` (streak untouched). `gradeCard` returns the new `reviewLogId`. UI: `Z` key / "Undo" button re-inserts the card at the front of the queue; disabled once another card is graded.
- **Session progress**: header shows `n / total`, due vs new remaining, elapsed time; a thin progress bar.
- **Shortcut help overlay**: `?` opens a modal listing all keys; `Esc` closes. Keyboard handling must ignore keys while the flag popover or help overlay is open, and while a grade is pending.
- **Empty and error states**: no cards due → friendly screen with "study ahead" link to `/cards`; server action failure → inline error and retry, never a blank page.
- Tests: extend `tests/session.test.ts` for scope filtering of the pure queue builder (add `scope` param); `tests/undo.test.ts` for the pure rollback wrapper in `src/lib/fsrs.ts`.

## C. Stats, theme, PWA
- **Stats page**: 12-week review heatmap (CSS grid, no lib), retention forecast (due cards per day for next 14 days), per-track mature %, average grade per weekday, total time spent (sum of `duration_ms`). Queries in `src/lib/queries/stats.ts`; pure aggregation helpers in `src/lib/stats.ts` with `tests/stats.test.ts`.
- **Theme**: light/dark toggle in the nav, persisted in `localStorage`, honours `prefers-color-scheme` by default, no flash (inline script in root layout sets `data-theme` before paint). Tailwind v4 `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *))`.
- **PWA basics**: `src/app/manifest.ts`, theme-color meta, icons under `public/icons/` (generate simple SVG → PNG is not required; SVG icon is fine), `viewport` export. No service worker.
- **Mobile polish**: grade buttons full-width on <640px, sticky bottom bar in the review session, nav collapses to icons.

## Shared rules
- Reuse `src/components/review/*` for card rendering; extract a `CardBody` if needed rather than duplicating.
- No `any`, no new state libraries, server actions only.
- Commit on your branch with a conventional message and the trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
