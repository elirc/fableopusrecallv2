# 07 — Server actions, transactions and failure

> **Status on `main` (checked 2026-10-06).** R3 (`50789f5`, merged in `0b60b1b`) rebuilt the write path around this entry's findings. Read `src/lib/actions/review.ts:56-166` next to the old version (`git show 7c71283:src/lib/actions/review.ts`).
>
> - **Lost update / double submit: guarded by compare-and-set.** The client sends `expectedReps`. The server returns `{ stale: true, reason: "reps" }` without writing if `reps` changed (`:79`), and the `UPDATE` itself is conditional on `reps = expectedReps` *and* the card still being active (`:103-114`). Only after that update returns a row does the log + XP `db.batch` run (`:119-144`).
> - **Status guard: added** (`:78`, plus the `EXISTS` at `:110`). The client drops a card that comes back `inactive` (`ReviewSession.tsx:145-151`).
> - **Fire-and-forget: gone.** The client awaits the grade, adds XP only from the server's `xpEarned`, and on failure keeps the card and shows a Retry banner (`ReviewSession.tsx:134-176`).
> - **New failure mode to study:** if the batch fails *after* the state update, the action tries to put the old state back (`review.ts:146-155`) so a retry isn't rejected as stale. That compensation is best-effort, and a `console.error` is its only trace.
> - **Still open:** there's no idempotency key. If the response is lost *after* both writes commit, the retry comes back `stale`, so nothing is double-counted, but the session summary misses that grade's XP. Reads still happen outside any transaction, and `getSettings` still runs on every grade (now in parallel with the other two reads, `:68-76`).

## Context in this repo

`gradeCard` (`src/lib/actions/review.ts:27-102`) is the system's hot write path. In order, it:

1. `assertAuthenticated()`, then validates input with Zod (`:28-29`).
2. `getSettings()`, **HTTP round trip 1** (`:32`).
3. Selects the card joined to its state, **round trip 2** (`:35-39`).
4. Computes `gradeState` and `xpForReview` in memory (`:42-43`).
5. Selects `user_stats`, **round trip 3** (`:45`), and computes `applyActivity` in memory.
6. Sends one `db.batch` of three statements, **round trip 4** (`:58-94`):

```ts
// src/lib/actions/review.ts:56-58, 84-88
// neon-http cannot hold an interactive `db.transaction`; `db.batch` sends these statements
// in one HTTP request that Neon runs inside a single transaction, so they commit or fail together.
await db.batch([
  ...
      .onConflictDoUpdate({
        target: userStats.id,
        set: {
          xp: sql`${userStats.xp} + ${xpEarned}`,
          currentStreak: streak.currentStreak,
```

On the client (`ReviewSession.tsx:46-60`), grading is **optimistic and fire-and-forget**: the summary updates, the UI moves on, and a rejected promise shows a 3.5-second notice. There's no retry, no rollback of the summary, and no record of the lost grade.

`flagCard` (`src/lib/actions/flag.ts:15-31`) batches "insert flag + set `status = 'flagged'`" only for `reason === "wrong"`. `saveSettings` (`src/lib/actions/settings.ts:28-32`) batches three upserts.

## The junior view vs the senior view

**Junior:** "It's in a transaction, so it's safe." The batch is atomic, so the job is done.

**Senior:** atomicity is one property out of several. For each write path, ask:

- **Atomic?** Yes for the three statements in the batch. No for the whole operation: the reads in steps 2–5 happen *outside* it. This is **read-compute-write without a lock or version check**, which is the classic lost-update shape. The handoff names it: "two tabs grading the same card would double-count XP".
- **Idempotent?** No. There's no request id. If a grade's HTTP response is lost after the commit (a flaky mobile connection) and anything retries, the second call reads the *updated* state and grades again. Entry 04 shows what that means: a new card graded Good twice goes from Learning (+10 min) to **Review (+4 days)**. The double submit doesn't just duplicate a log row. It moves the learner's schedule forward.
- **Which parts are safe under concurrency?** `xp` uses ``sql`${userStats.xp} + ${xpEarned}` ``, an atomic increment evaluated inside the DB, so concurrent grades never lose XP. The streak fields are **values computed from a stale read** and written last-writer-wins. That's safe here only because concurrent grades on the same day compute identical streak values. It's still worth seeing that the same statement has one concurrency-safe column and several that are safe only by coincidence.
- **What does failure look like to the user?** A 3.5-second toast, then nothing. The summary still counts XP that was never saved. The card is still due server-side, so it comes back next session. That's recoverable, but it's silent.
- **What's validated?** `gradeInput` checks the shape. Nothing checks that the card is `active`. A retired or flagged card can be graded by any caller that knows its id.

## Decisions made here and why

- **`db.batch` instead of `db.transaction`**, forced by neon-http (entry 01). Neon runs the batch as one non-interactive transaction, and the cost is that no statement can depend on another statement's result.
- **Accept the race for v1** (`handoff/README.md` "Known gaps": "Fine for one user... Not worth fixing in v1"). That's a legitimate senior call *if written down*, and it was. The mistake would be carrying that acceptance into M3, when `curate --apply` becomes a second writer to `cards`.
- **Optimistic UI.** Grading has to feel instant at 100+ cards per session, so waiting 200–400 ms for four sequential Neon round trips per card was rejected. The trade-off is weaker durability of feedback, and that's the part to strengthen.
- **Server actions over fetch-to-route-handler**: typed arguments, no API layer. Server actions don't give you retries, idempotency keys or timeouts, so you build those yourself.

## How I'd break it

1. **Two tabs, one card.** Open `/review` in two tabs. Grade card 17 "Good" in both within a second. Both read `reps = 0`, both write `reps = 1`, and you get two `review_logs` rows and double XP. Detect it: `SELECT card_id, count(*) FROM review_logs GROUP BY card_id, date_trunc('second', review) HAVING count(*) > 1`.
2. **Lost response, sequential retry.** Throttle the network in DevTools so the response times out after the commit. Any future "retry on failure" code, added naively, re-grades and graduates the card (see above). This is why idempotency has to come *before* retries.
3. **Grade a retired card.** Call the action directly with the id of a card whose `status = 'retired'`. It succeeds and writes a log. That doesn't matter today. It will matter when curation retires a card mid-session, and the session keeps offering it because `ReviewSession` holds its card list client-side.
4. **Settings row fails validation mid-grade.** `getSettings` silently falls back to defaults (entry 03), so the grade is computed with `desiredRetention = 0.9` and `timezone = UTC` instead of your values. The scheduling and streak are wrong, and no error is raised.
5. **Swallowing `redirect()`.** In `saveSettings`, `redirect()` works by *throwing* a special error. If someone later wraps the body in `try { ... } catch (e) { return { error: String(e) } }`, the success redirect is caught and returned as an "error". Next's docs say to call `redirect` outside `try` for this reason.

## Exercises

1. ⭐⭐ **Idempotent `gradeCard`.** *Half done on main:* the `reps = expectedReps` check and the typed stale result exist, but there's no `client_review_id` and the writes are two round trips, not one statement. Add `review_logs.client_review_id uuid UNIQUE` (migration `0001`). The client generates `crypto.randomUUID()` per grade *before* calling. Rewrite the three writes as **one SQL statement**, which also removes the batch's cross-statement limitation:

   ```sql
   WITH upd AS (
     UPDATE card_states SET ... WHERE card_id = $1 AND reps = $expectedReps
     RETURNING card_id),
   log AS (
     INSERT INTO review_logs (...) SELECT ... FROM upd
     ON CONFLICT (client_review_id) DO NOTHING RETURNING xp_earned)
   INSERT INTO user_stats (...) SELECT ... FROM log
   ON CONFLICT (id) DO UPDATE SET xp = user_stats.xp + EXCLUDED.xp, ...;
   ```

   *Accept:* a test (PGlite, see entry 06) shows that calling twice with the same `client_review_id` gives one log row and XP counted once, and that a stale `expectedReps` changes nothing and returns a typed `{ status: "stale" }` result.
2. ⭐ **Guard the status.** *Done on main* (`review.ts:78,110`). Add `eq(cards.status, "active")` to the select at `review.ts:39`, and decide what the client does with a "card not active" result. *Accept:* a manual test with a flagged card, plus a sentence in the commit on why the client gets a result instead of a thrown error.
3. ⭐⭐ **Durable client queue.** Put each grade into a `pendingGrades` array persisted to `localStorage`, retry with exponential backoff (1 s, 2 s, 4 s, max 5), and show "N grades unsynced". Only safe *after* exercise 1. *Accept:* go offline, grade 5 cards, go online, and all 5 land exactly once.
4. ⭐⭐ **Cut round trips.** Merge the card and stats selects into one query, and pass `timezone`/`desiredRetention` from the session payload (validated server-side against the settings row by version, or re-read only on mismatch). *Accept:* grading goes from 4 round trips to 2, measured with timestamps in a server log.

## Interview angle

- **"What's the difference between atomic and idempotent?"** Atomic means the writes commit together or not at all. Idempotent means doing the operation twice has the same effect as doing it once. Recall's first `gradeCard` batch was atomic but not idempotent, so a retried grade graduated a learning card. `main` now rejects the retry with a version check on `reps`, which stops double effects but can't tell "already applied" from "someone else moved it". A client-generated review id with a unique constraint can.
- **"How do you prevent lost updates without locks?"** Optimistic concurrency: include a version column in the `WHERE` of the update (here `reps` works as one) and treat zero updated rows as a conflict. Where possible, move computation into SQL (`xp = xp + n`) so there's nothing stale to overwrite.
- **"Your DB driver doesn't support interactive transactions. What do you do?"** Plan all writes up front and send them as one batch, or collapse them into a single statement with data-modifying CTEs so later writes depend on earlier ones. If you truly need read-then-write inside a transaction, use a driver that can hold one (the WebSocket `Pool`) for that path only.
- **"When is optimistic UI a mistake?"** When a failed write can't be reconciled or retried safely. Optimistic UI plus idempotent writes plus a durable retry queue is sound. Optimistic UI plus fire-and-forget, which is what Recall had at M1, is fine for a single user until the first flaky train ride. `main` now waits for the server and offers Retry, which trades a little speed for never showing XP that wasn't saved.

## Further reading

- Stripe Engineering, "Designing robust and predictable APIs with idempotency" (blog). The idempotency-key pattern.
- PostgreSQL docs, "WITH Queries: Data-Modifying Statements in WITH" (7.8.4). The single-statement technique for exercise 1.
- Martin Kleppmann, *DDIA* ch. 7 "Transactions", section on lost updates and compare-and-set.
- Next.js docs, `redirect` API reference ("call `redirect` outside `try/catch`"), and "Server Actions and Mutations".
