# 00 — How to read this codebase

> **Status on `main` (checked 2026-10-06).** The trace below is the code at `7c71283`. On `main` the grade loop is different: `gradeCard` (`src/lib/actions/review.ts:56-166`) runs the three reads in one `Promise.all` (`:68-76`), then a compare-and-set `UPDATE ... WHERE reps = expectedReps` (`:103-114`), then a `db.batch` for the log and XP (`:119-144`). The client now **awaits** the grade and shows a Retry banner on failure (`ReviewSession.tsx:134-176`). Break 2 is fixed (`dashboard.ts:38` counts only active cards through `countActiveCardsWithState`), and so is break 4. Breaks 1 (the answer is in the RSC payload, `queries/session.ts:104-114`) and 3 (no `LIMIT` on the due query, `queries/session.ts:77-79`) still reproduce.

## Context in this repo

Recall has about 2,000 lines of TypeScript. That's small enough to read in one sitting, so it's a good place to practise reading code in a deliberate order instead of opening files in the order they're listed. Read in this order:

1. **Intent:** `docs/PLAN-M1.md` §2–4, then `handoff/README.md` "Known gaps". The plan says what the code is *meant* to do. The handoff says where the author already knows it falls short.
2. **Data model:** `src/db/schema.ts`. Nearly every other file depends on these nine tables.
3. **The write path**, the one place the system changes state during normal use: `src/lib/actions/review.ts:27` `gradeCard`.
4. **The read path** that feeds it: `src/lib/queries/session.ts:16` `loadSession`.
5. **Pure logic** used by both: `src/lib/fsrs.ts`, `src/lib/session.ts`, `src/lib/streak.ts`, `src/lib/xp.ts`, `src/lib/dates.ts`.
6. **The edges:** `src/middleware.ts` (the only way in), `scripts/seed.ts` (the only way content gets in).
7. **UI last:** `src/components/review/ReviewSession.tsx`.

Trace one full request, the "grade a card" loop:

```
GET /review
  middleware.ts:6        -> cookie HMAC check, else redirect /login
  (app)/review/page.tsx  -> loadSession()
  queries/session.ts:40  -> due cards (no LIMIT)
  queries/session.ts:44  -> new cards (LIMIT newAllowance)
  queries/session.ts:53  -> previewSchedule() per card, 4 FSRS runs each
  ReviewSession.tsx      -> keyboard loop, optimistic advance
  ReviewSession.tsx:54   -> gradeCard(id, rating, durationMs), fire-and-forget
  actions/review.ts:58   -> db.batch([update card_states, insert review_log, upsert user_stats])
```

Here is the line where the UI stops waiting for the server:

```tsx
// src/components/review/ReviewSession.tsx:52-57
setSummary((s) => ({ reviewed: s.reviewed + 1, xp: s.xp + xp, again: s.again + (rating === 1 ? 1 : 0) }));
advance();
gradeCard(current.card.id, rating, durationMs).catch((err: unknown) => {
  console.error(err);
  setNotice("Saving that grade failed; it will not count. Check your connection.");
});
```

That one call is where the product's main trade-off shows: the UI feels fast, and in exchange a grade that fails to save is never retried.

## The junior view vs the senior view

**Junior:** opens `src/app/` because that's where the pages are and reads JSX top-down. Learns what the screens look like. Reads `schema.ts` as a list of columns. Treats every file as equally important.

**Senior:** looks for the few places where state changes, since that's where bugs cost money. Here there are exactly four: `gradeCard`, `flagCard`, `saveSettings` and the CLIs (`seed`, `reset-progress`). Everything else only reads. For each write they ask:

- What's the invariant? (Every `cards` row has a `card_states` row. `user_stats` has one row with `id = 1`.)
- Who enforces it: the DB, the code, or nobody? The first invariant is enforced by nobody (entry 03).
- What happens if the write runs twice, halfway, or at the same time as another one?

Seniors also read the *negative space*: what's missing. There's no `LIMIT` on the due query (`session.ts:40-42`), no check on `cards.status` in `gradeCard`, and no test that touches a database. Those gaps say more about the risk than the code that's there.

A senior also time-boxes the reading. Two hours of reading followed by a written list of invariants, open questions and suspected bugs is worth more than two days of reading with nothing written down.

## Decisions made here and why

- **The layering is written down, not inferred.** `handoff/README.md` "Conventions" says pure logic lives in `src/lib/*` with no DB imports, and DB access only in `src/lib/queries/*`, `src/lib/actions/*` and `scripts/*`. That rule tells you where to look. Entry 01 shows the one file that breaks it.
- **Plans before code.** `docs/PLAN-M1.md` was committed on Sep 11 (`dc1c56c`), six days before the code (`676f189`). The plan is the spec. When code and plan disagree, one of them is a bug. Decide which one.
- **CHALLENGE markers** (`docs/PLAN-M1.md:84-88`) flag the decisions the author was least sure of. Read them as "the design review agenda".
- **Rejected alternative:** a README-only onboarding with no plan docs. That would have been faster to write, but it would have lost the *why* and the rejected options, which are exactly what you need when changing the code.

## How I'd break it

These are reading exercises. Each one is a thing the code does that you'd only notice by tracing it.

1. **The answer ships to the browser before reveal.** `SessionCard.card` includes `answer` and, for MCQ, `payload.answerIndex` (`src/lib/session.ts:4-14`). Open DevTools on `/review` and you can read the RSC payload. That's harmless for a single-user self-quiz and a real flaw in any multi-user quiz product. Detect it by searching the page's network response for a known answer string.
2. **The "No cards yet" check and the track bars count different things.** `src/lib/queries/dashboard.ts:46` counts `cards` with no status filter, while the track bars at `:63` filter `status = 'active'`. After curation retires every card, the dashboard still thinks there is content.
3. **A backlog makes `/review` slow in proportion to the backlog.** Come back after two weeks off with 800 due cards. `loadSession` loads all 800 and runs `previewSchedule` (a `scheduler.repeat` that computes all four ratings) on each, then serialises all of them to the client. You'd see it as a slow TTFB on `/review` and a large RSC payload.
4. **A grade can be lost with no durable record of it.** Go offline mid-session. `gradeCard` rejects, the notice shows for 3.5 s (`ReviewSession.tsx:86-90`), and the card is gone from the queue. The card is still due in the DB, so it comes back next session. But the session summary counted XP that was never stored.

## Exercises

1. ⭐ **Request trace.** Write out the full call graph for a grade (client → action → DB statements), marking each network round trip. `gradeCard` makes four sequential round trips: `getSettings`, the card select, the stats select, and the batch. *Accept:* your diagram lists all four with file:line, and names the one you'd remove first (hint: settings could be passed in or cached). Then draw the same graph for `main`. **Check:** your `main` diagram has three sequential stages (parallel reads, the conditional update, the batch), and you can say why the update can't go inside the batch (`review.ts:95-102` explains it).
2. ⭐ **Invariant inventory.** List every invariant the system relies on (at least 8). For each one, say where it's enforced: a DB constraint, Zod, app code, or nowhere. *Accept:* a table in your journal. At least two rows must honestly say "nowhere".
3. ⭐⭐ **Status filter audit.** *Done on main in `298d261`* (shared predicates in `src/lib/queries/predicates.ts`). Grep every query that touches `cards` and record whether it filters `status`. Fix `dashboard.ts:46` so it counts only active cards, or rename the field to `allCards` if you decide the number is meant to include everything. *Accept:* one commit, with a sentence in the message explaining which meaning you chose and why.

## Interview angle

- **"How do you ramp up on an unfamiliar codebase?"** Start from the data model and the write paths, not the UI. In Recall that means `schema.ts`, then `gradeCard`. The four state-changing entry points are where correctness matters, and the read paths are projections of them.
- **"What do you look for in the first hour?"** Invariants and who enforces them, unbounded operations, and the tests that don't exist. For example, `loadSession` has no `LIMIT` on due cards, and no test touches Postgres. Those two facts say more about production risk than any single function does.
- **"How do you use design docs?"** As a spec to diff the code against. `PLAN-M1.md` §4 says `gradeCard` runs "in one transaction". The code uses `db.batch` because neon-http can't hold an interactive transaction. That mismatch is documented at `review.ts:56-57`, and finding and verifying mismatches like it is the job.
- **"How do you know when you understand a system well enough to change it?"** When you can predict what a change will break before you run the tests. A practical check: write down which tests should fail for a proposed edit, make the edit, and compare.

## Further reading

- Michael Feathers, *Working Effectively with Legacy Code*. "Seams" is the vocabulary for the pure/I/O split this repo relies on.
- Next.js docs, "Server Actions and Mutations" (nextjs.org/docs/app). Needed to trace what `"use server"` actually compiles to.
- Drizzle ORM docs, "Select" and "Joins". The query-builder shapes you'll be reading in `src/lib/queries/*`.
