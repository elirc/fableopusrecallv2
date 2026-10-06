# 10 — Code review like a senior

> **Status on `main` (checked 2026-10-06).** The worked example below was fixed in `0145ef5`: the key handler now returns early on `e.repeat`, IME composition and modifier keys (`src/components/review/ReviewSession.tsx:309`), and every advance starts a 300 ms input lock (`INPUT_LOCK_MS`, `:44`). The independent Opus review found the same bug (`docs/reviews/2026-09-23-opus.md`, F4), plus a double-click variant this entry missed. Of the eight review steps, the findings under 2, 3, 4 and 5 are fixed (see the status boxes in entries 02, 03, 05 and 07). Step 6 (no `LIMIT` on the due query, now `queries/session.ts:77-79`) and step 7 (no DB tests) still hold. The M1 commit and its line numbers are unchanged, so exercise 2 works exactly as written.

## Context in this repo

The M1 commit `676f189` (70 files, 9,991 insertions) has never had a full review. The handoff says "nobody has read every file line by line" and recommends a `/code-review` pass as the first task. This entry is that review, written up as the worked example.

Here is a finding a line-by-line reader would skip, because every line is fine on its own:

```tsx
// src/components/review/ReviewSession.tsx:101-116
if (!revealed) {
  if (current.card.type === "mcq" && key in MCQ_KEYS) {
    e.preventDefault();
    selectChoice(MCQ_KEYS[key]);
    return;
  }
  ...
} else if (key >= "1" && key <= "4") {
  e.preventDefault();
  grade(Number(key) as Rating);
```

On an MCQ, `3` means "pick choice C and reveal" (`MCQ_KEYS["3"] = 2`, `:18`). Once revealed, `3` means "grade Good". There's no `e.repeat` check, so **holding `3` a moment too long picks C, reveals, and grades Good**, even when C was wrong. The learner never sees the explanation. The bug only appears when you think about the *sequence* of events, not any single line.

## The junior view vs the senior view

**Junior reviewer:** reads top to bottom and comments on what's in front of them: naming, formatting, `and(eq(cards.status, "active"))` wrapping a single condition (`queries/dashboard.ts:32`). Approves when nothing looks wrong. Twenty comments, all the same weight.

**Senior reviewer:** reviews **in order of blast radius** and says how severe each finding is:

1. **Does it do the right thing?** Diff it against the spec (`PLAN-M1.md`). Example: §4 says one transaction, and the code uses `db.batch` with a justified comment. That's fine. §3 says "only accept POST" for login. Server actions are POST-only, so that holds too.
2. **Security boundary.** `middleware.ts:31` excludes every path *starting with* `login` (entry 02). The page loaders have no second check.
3. **Data integrity.** `scripts/seed.ts:68-70` has non-atomic inserts that leave orphans a re-seed can't repair (entry 03). The neon-http migrator isn't transactional (entry 03).
4. **Concurrency and failure.** `gradeCard` is read-compute-write with no version check and no idempotency (entry 07).
5. **Time and locale.** A negative gap resets the streak (`streak.ts:47-48`). DST-at-midnight zones break `startOfLocalDayUTC` (entry 05).
6. **Performance at 10×.** The due query has no `LIMIT` and a per-card `previewSchedule` (`queries/session.ts:40-53`).
7. **Tests: do they test the promise?** No DB, auth or action tests (entry 06).
8. **Readability and nits**, clearly labelled and optional.

The senior also knows **what not to say**. The redundant `cards_lesson_id_idx` is real, but at 769 rows it's a "nit/follow-up", not a blocker. Nobody wants a review that blocks a milestone over it.

**How a senior writes a comment:** observation → consequence → suggestion → severity. Compare:

> *Junior:* "Should this check `e.repeat`?"
>
> *Senior:* "**[P2, correctness]** `ReviewSession.tsx:112` — on MCQ, `1`–`4` both select-and-reveal and grade. Holding a key auto-repeats, so one long press grades the card Good (or Again) before the learner sees whether they were right. Suggest `if (e.repeat) return;` at the top of `onKey`, and a short input lock (~250 ms) after reveal. Not a blocker for M1 deploy, but should land before daily use."

## Decisions made here and why

- **Severity labels (P0–P3 or blocker/should/nit).** They let an author, human or agent, triage 20 comments in 2 minutes. Rejected: unlabelled comments, where every nit reads like a blocker and every blocker reads like a nit.
- **Review the design, not just the diff.** A CHALLENGE marker (`PLAN-M1.md:84-88`) is an invitation to argue design in review. The same goes for `handoff/README.md` "Known gaps". A senior checks that each accepted risk is still acceptable *given what's being added next*. For example, "no row lock is fine for one user" stops holding once `curate --apply` becomes a second writer.
- **Agent-written code gets a checklist, not vibes** (entry 09). Look first at weakened tests, APIs that may not exist, and invariants that span files.

## How I'd break it

These are review failures: ways a review can pass and still miss the problem.

1. **Reviewing only the diff.** The M2 refactor moves the two-insert seed path into `drizzleStore().insertCards` (`scripts/lib/content.ts`, uncommitted). In a diff it reads as a clean extraction. Whether it's *correct* depends on the orphan problem, which isn't in the diff.
2. **Trusting the test count.** A PR description that says "all 108 tests pass" gets approved. Test count says nothing about coverage of what changed. Check which test files the PR touched, and whether any of them exercise the changed paths.
3. **Bikeshedding hides the blocker.** Twelve naming comments and one sentence about the matcher regex. The author fixes the twelve and misses the one. Put blockers first and label them.
4. **Approving mega-commits.** 9,991 lines can't be reviewed. Past about 400 lines, review quality falls off a cliff. The fix is upstream: split the work (entry 09).
5. **Reviewing without running it.** Some bugs, like the key-repeat on MCQ, only show up in use. `pnpm dev` plus five minutes of real reviewing is part of the review.

## Exercises

1. ⭐ **Fix the repeat bug.** *Done on main* in `0145ef5`; compare your guard with `ReviewSession.tsx:308-309` and `isLocked` (`:53`). Add `if (e.repeat) return;` in `ReviewSession`'s key handler, plus a 250 ms grade lock after reveal (a ref timestamp). *Accept:* holding `3` on an MCQ reveals but doesn't grade. Manual check noted in the commit message.
2. ⭐⭐ **Write the M1 review.** Review `git show 676f189 -- src/` with the 8-step order above. Produce 10–15 comments in the senior format with severities. *Accept:* at least 3 findings not mentioned anywhere in `upskilling/`. If you can't find 3, review harder: `src/components/review/*` is barely covered here.
3. ⭐⭐ **Review the M2 landing as a PR.** M2 landed in `4e5cc5b` (it also bumped `zod` from `^3.24.1` to `^4.6.5`). Review `git show 4e5cc5b` as if it were a PR, or push a branch at `4e5cc5b^` and open one against `4e5cc5b`. Specific checks: the Zod 3 → 4 migration doesn't change `cardSchema` semantics (run `tests/card-schema.test.ts` before and after), retries are bounded, `load` writes `reviewer_model` from `response.model` rather than the requested model, and no test got weaker. *Accept:* a review with severities, and a list of which findings the author (or agent) accepted.
4. ⭐⭐⭐ **Calibrate against an agent.** Run an independent review agent on the same M1 diff and compare. *Accept:* a table of both finding lists with agreement, unique finds and false positives, plus one paragraph on what the agent is systematically better or worse at. Two agent reviews of exactly this diff already exist in `docs/reviews/`. Write yours *before* opening them, then score yourself against both.

## Interview angle

- **"What do you look for first in a code review?"** Whether it does the right thing against the spec, then the security boundary, data integrity and concurrency. Style comes last, if at all. For example, a middleware matcher regex deserves more attention than 500 lines of JSX, because one character (`login` vs `login(/|$)`) decides whether a future route is public.
- **"How do you give feedback that gets acted on?"** Say the observation, the consequence and a concrete suggestion, and label the severity. Blockers go first. Nits are optional and marked as such. If a thread goes back and forth more than twice, take it to a call.
- **"How do you review a PR that's too big?"** Ask for it to be split, and meanwhile review the riskiest slice deeply (schema, auth, write paths) and the rest shallowly, *saying which is which* in the review. Approving 10k lines with "LGTM" says you read it all when you didn't.
- **"How do you review code you didn't write and don't fully understand?"** Trace one request end to end, list the invariants, and ask "what happens if this runs twice, halfway, or concurrently?" at each write. That finds most of the serious bugs in Recall without any FSRS expertise.

## Further reading

- Google, "Code Review Developer Guide": "What to look for in a code review" and "How to write code review comments".
- SmartBear/Cisco study, "Best Kept Secrets of Peer Code Review" (Jason Cohen). Where the ~400-line review limit comes from.
- Conventional Comments (conventionalcomments.org). A lightweight labelling scheme for severity and intent.
- Michael Lynch, "How to Do Code Reviews Like a Human" (blog, two parts).
