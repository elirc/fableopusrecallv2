# 12 — Refactoring and technical debt

> **Status on `main` (checked 2026-10-06).** Most of the register below was paid within a day. What was paid, and where:
>
> | # | Status | Where |
> |---|---|---|
> | 1 | **Open.** `==` and `===` still hash the same (entry 08 exercise 5 proves it) | `src/lib/dedup.ts:5-11` |
> | 2 | Paid | `dd1b62b` (Pool migrator in one transaction) |
> | 3 | Paid | `9e84e1a` (one CTE statement + orphan backfill) |
> | 4 | Mostly paid: version check and status guard, no idempotency key | R3, `review.ts:79,103-114` |
> | 5 | Paid, with the test this entry asked for | `2bac680`, `tests/auth.test.ts:89-132` |
> | 6 | Paid | `cd9c34c`, `3bd57d4` |
> | 7 | Half paid: per-key fallback yes, `getSettings` still in `lib/` | `716caa2`, `settings.ts:67-70` |
> | 8 | **Open.** Due query still has no `LIMIT` | `queries/session.ts:77-79` |
> | 9 | Paid: formatter cached per zone | `3bd57d4`, `dates.ts:6-25` |
> | 10 | Partly: shared predicates exist; `Rating` and the redundant index remain | `298d261` |
> | 11 | Paid: `lint` is now `eslint . --max-warnings=0` | `777f0b9` |
> | 12 | **Open.** No CI workflow; M2 still landed as one 29-file commit (`4e5cc5b`) | — |
>
> Two lessons in that table. First, item 1, which this entry ranks most urgent, is one of the few still open. It hasn't hurt yet only because nothing has been seeded into a real database (`handoff/README.md`, "Known gaps"), so its interest clock hasn't started. Second, the history played out as "How I'd break it" #1 predicts. The `ContentStore` refactor landed in `4e5cc5b` with the two-insert bug intact. The fix came later in its own commit, `9e84e1a`, but that commit also added the upsert plan and `--retire-missing` (733 lines over 5 files), so the orphan fix is one behaviour change among several.

## Context in this repo

Recall is two weeks old and already carries debt: some deliberate (written down in `handoff/README.md` "Known gaps"), some accidental (found while writing entries 00–11). A refactor is also in progress: the M2 pipeline agent is extracting the seed write path into a `ContentStore` interface in `scripts/lib/content.ts` (uncommitted), so `seed` and `load` share it and it can be tested with an in-memory stub:

```ts
// scripts/lib/content.ts (uncommitted M2 refactor) — drizzleStore().insertCards
async insertCards(rows) {
  const inserted = await db.insert(cards).values(rows).returning({ id: cards.id });
  const now = new Date();
  await db.insert(cardStates).values(inserted.map((r) => emptyStateRow(r.id, now)));
  return inserted.length;
},
```

It's a good refactor: it adds a seam, and a second caller now reuses the logic instead of copying it. It also **faithfully preserves the orphan bug** from `scripts/seed.ts:68-70` (entry 03), and now two commands have it. A refactor is supposed to preserve behaviour, bugs included, so the fix has to be a separate, deliberate change.

Here is the combined debt register, with the reasoning a senior uses: **interest** (how the cost grows if you wait) vs **principal** (the cost to fix now).

| # | Debt | Where | Interest (if you wait) | Principal | Pay by |
|---|---|---|---|---|---|
| 1 | Operator-blind `normalizePrompt` (`==` ≡ `===`) | `lib/dedup.ts:8` | **Compounds**: every row loaded with the old hash must be rehashed later | Small now, a migration later | Before the first M2 `load` |
| 2 | Non-transactional migrator | `scripts/migrate.ts` + neon-http | One bad statement leaves prod half-migrated | Swap to the `neon-serverless` migrator | Before the first real `db:migrate` |
| 3 | Orphan-prone two-insert path | `seed.ts:68-70` → `content.ts` | Grows with every load. Orphans are invisible | One CTE or a repair query | Before M2 `load` |
| 4 | `gradeCard` not idempotent, no version check | `actions/review.ts` | Grows with any retry logic or a second writer (curate) | Migration + one statement | Before a retry queue or `curate --apply` |
| 5 | Matcher excludes `login*` and dotted paths | `middleware.ts:31` | Zero until a route is added, then a security incident | Regex + test | Before adding any route |
| 6 | Negative-gap streak reset, DST-midnight day start | `streak.ts:47`, `dates.ts:35-42` | Constant (rare triggers) | Two small fixes with tests | Anytime, and cheap |
| 7 | `getSettings` in `lib/`, all-or-nothing fallback | `lib/settings.ts:30-41` | Constant, but silent when triggered | Move + per-key fallback | With the next settings change |
| 8 | Unbounded due query + per-card preview | `queries/session.ts:40-53` | Grows with backlog size | `LIMIT` + paging | When the backlog exceeds ~200 |
| 9 | `new Intl.DateTimeFormat` on every `partsIn` call | `lib/dates.ts:6` | Grows with review count (`stats.ts:30` calls it per log row) | Cache per tz | When the stats page slows down |
| 10 | Duplicated predicates, `Rating` in `xp.ts`, redundant `cards_lesson_id_idx` | various | Low | Small | Opportunistically |
| 11 | `next lint` deprecated | `package.json` `lint` | A future Next major removes it | Run the codemod | Before the Next 16 upgrade |
| 12 | No CI, mega-commits | repo process | Every change is harder to review and bisect | One workflow file | This week |

## The junior view vs the senior view

**Junior:** debt means "ugly code". Refactoring means rewriting it prettier, ideally in the same PR as the feature. Rank by annoyance. "We'll clean it up later."

**Senior:** debt is a **loan with an interest rate**, and you pay the highest-interest loans first, not the ugliest code:

- **Item 1 is the most urgent-looking-harmless item on the list.** Changing `normalizePrompt` changes `promptHash`, and `prompt_hash` is stored with a unique index (`schema.ts:93`). Nothing has been seeded into a real DB yet, so today the fix costs one edit and a test. After the first `pnpm seed`, 769+ cards carry old hashes, and after an M2 run there will be thousands. Every row inserted before the fix is a row to rehash (or a duplicate `seed` will insert) after it. Fixing it is cheap now and more expensive with every row loaded.
- **Item 5 has no interest until the moment it has a lot.** It costs nothing until someone adds `/login-history` or `/export.csv`, and then it's a data exposure. Debt like that gets a test that fails when the trigger happens, not a calendar date.
- **Item 10 may never be worth paying.** At this scale, a redundant index costs nothing you can measure.
- **Two hats** (Fowler): a commit either changes structure *or* changes behaviour, never both. Structural commits keep all tests green with no test edits. Behavioural commits add or change tests. The M2 `ContentStore` extraction is a correct structural commit, and the orphan fix has to follow as its own behavioural commit.
- **Characterisation tests first.** Before refactoring `gradeCard` (entry 07), pin its current behaviour, including the bad parts, like "double grade graduates the card" (entry 04 exercise 2). Then the refactor proves it changed nothing, and the fix proves it changed exactly one thing.

## Decisions made here and why

- **Deliberate debt, written down.** The handoff lists the row-lock gap, `db.batch`, login throttling and the `next lint` deprecation, each with a reason ("Fine for one user", "Not worth fixing in v1"). That's how a senior takes on debt: named, justified, and with a trigger for revisiting. Rejected: fixing everything before shipping M1, which would have been slower and fixed things that may never matter.
- **Seams before features.** The M2 refactor put a store interface in place *before* adding `load`, so `pipeline.mock.test.ts` can run with no Postgres (`PLAN-M2-M4.md` "Test additions"). That's refactoring as preparation ("make the change easy, then make the easy change").
- **The curate CLI is the planned debt-repayment mechanism for content.** "If you want a paper trail, the `curate` CLI (M3) is the intended mechanism for fixing bad cards later, not manual review now" (`handoff/README.md`).

## How I'd break it

1. **Mix a refactor with a fix.** Fix the orphan bug inside the `ContentStore` extraction commit. The in-memory stub test still passes (it has no orphans to begin with), the diff is 300 lines, and the reviewer can't tell which lines change behaviour. A later revert of "the refactor" silently reverts the fix too.
2. **Change the hash without a migration.** Ship the operator-aware `normalizePrompt` (entry 08 exercise 1) on its own. The next `pnpm seed` computes new hashes for existing cards, the `seen.has(row.promptHash)` check (`seed.ts:59`) misses, and every card whose prompt has an operator gets **inserted a second time**, new learning state included. Detect it: the per-file "inserted" count on a re-seed should be 0.
3. **Refactor without characterisation.** Rewrite `startOfLocalDayUTC` "more cleanly" without the property test from entry 05. It passes the six existing examples and breaks a zone they don't cover.
4. **Let accepted debt outlive its premise.** "No row lock, fine for one user" was written when `gradeCard` was the only writer. Add `curate --apply` and a durable client retry queue, and the premise is gone while the debt stays marked accepted. Every accepted-debt note needs its premise written next to it.

## Exercises

1. ⭐ **Own the register.** Copy the table above into `docs/DEBT.md`, add a "premise" column (why it's acceptable today) and a "trigger" column (what event makes it due), and add at least 3 items you've found yourself. *Accept:* every row has a trigger that is an event ("before M2 load"), not a date.
2. ⭐⭐ **Two-hats `gradeCard`.** Commit 1: extract a pure `planGrade({ row, stats, settings, now, rating })` into `src/lib/grade.ts` returning `{ nextRow, log, xpEarned, streak }`, with tests, and `gradeCard` just calls it. No test edits elsewhere, and no behaviour change. Commit 2: add the `status === "active"` check (entry 07 exercise 2) with its test. *Accept:* `git show --stat` shows commit 1 touching no existing test file. (On `main` the status check already exists, so do commit 2 from `7c71283`, or replace it with the `client_review_id` change from entry 07 exercise 1.)
5. ⭐ **Audit one real fix commit for two hats.** *Goal:* practise reading a commit for how many behaviour changes it carries. Run `git show --stat 9e84e1a` and `git show 9e84e1a -- scripts/lib/content.ts`. *Check:* list every distinct behaviour change you find (at least three: the atomic card + state insert, the orphan backfill, update-in-place of changed cards, `--retire-missing`), and for each name the test in `tests/seed-plan.test.ts` or `tests/pipeline.mock.test.ts` that pins it, or write "untested". Then propose the commit split you'd have asked for in review.
3. ⭐⭐ **Pay item 9 with evidence.** *Done on main* in `3bd57d4`, but without the benchmark. Do it from `7c71283` so you have a before number. Add a `vitest bench` for `localDayISO` over 10k instants, then cache `Intl.DateTimeFormat` per `tz` in a module-level `Map`. *Accept:* before/after numbers in the commit message, and `tests/dates.test.ts` unchanged and green.
4. ⭐⭐⭐ **Pay item 1 properly.** Add `normalizePrompt` v2 (entry 08), plus `scripts/rehash-prompts.ts` that recomputes `prompt_hash` for all cards in one `db.batch` of updates and aborts if any v2 hashes collide within a lesson (printing the pairs). *Accept:* on a Neon branch with seed data, re-running `pnpm seed` after the rehash inserts 0 cards, and the collision report is in your journal.

## Interview angle

- **"How do you prioritise technical debt?"** By interest rate, not by how ugly the code is: how fast the cost of fixing grows, and how bad the failure is when it triggers. A dedup hash that's stored in a unique index gets more expensive with every row loaded, so it goes first. A redundant index at 800 rows may never be worth fixing.
- **"How do you refactor safely without good tests?"** Write characterisation tests that pin current behaviour, including behaviour you think is wrong, then refactor in small structural commits with no test edits. Fix bugs in separate commits whose test diffs show exactly what changed.
- **"How do you get time for refactoring?"** Attach it to the feature that needs it ("make the change easy, then make the easy change"). In this repo, the `ContentStore` seam was built as part of M2 because `load` needed it, not as a standalone cleanup project.
- **"When is it right to take on debt?"** When the premise is written down and there's a trigger for revisiting. "No row lock, one user" was the right call for M1, and it becomes the wrong call the moment a second writer appears. The failure mode isn't taking on debt, it's forgetting the premise.

## Further reading

- Martin Fowler, *Refactoring* (2nd ed.), ch. 2 "Principles in Refactoring". Two hats, preparatory refactoring.
- Ward Cunningham, "The WyCash Portfolio Management System" (OOPSLA 1992 experience report). The origin of the debt metaphor, and it's about learning, not sloppiness.
- Michael Feathers, *Working Effectively with Legacy Code*, ch. 13 "Characterization tests".
- Kent Beck, *Tidy First?* (2023). When to tidy before, after or never, framed as options and cost.
