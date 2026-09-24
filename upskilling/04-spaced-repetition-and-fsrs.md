# 04 — Spaced repetition and FSRS

## Context in this repo

Recall doesn't implement a scheduling algorithm. It wraps `ts-fsrs` (4.7.1, pinned `~4.7.1` in `package.json` so scheduler changes only arrive deliberately) in one small module, `src/lib/fsrs.ts`, with three jobs: map DB rows to and from the library's `Card`, build a scheduler from user settings, and expose `gradeState` / `previewSchedule`.

```ts
// src/lib/fsrs.ts:55-58
export function createScheduler({ desiredRetention }: { desiredRetention: number }): FSRS {
  // Fuzz off so previews shown on the grade buttons match what grading actually schedules.
  return fsrs(generatorParameters({ request_retention: desiredRetention, enable_fuzz: false }));
}
```

```ts
// src/lib/fsrs.ts:123-126
const scheduler = createScheduler({ desiredRetention: retention });
const item: RecordLogItem = scheduler.next(rowToFsrsCard(row), now, GRADE[rating]);
return {
  nextRow: fsrsCardToRow(item.card, row.cardId),
```

The model: each card has **stability** (days until recall probability drops to the target), **difficulty** (1–10), and a **state**: New (0), Learning (1), Review (2), Relearning (3). `request_retention` (`desired_retention` setting, 0.70–0.97 per `lib/settings.ts:8`) sets how far recall probability may decay before the card comes due.

What the wrapper produces for a brand-new card at retention 0.9 (I ran `previewSchedule` on `emptyStateRow`):

| Grade | Next due | Label from `intervalLabel` |
|---|---|---|
| Again | +1 min | `<10m` |
| Hard | +5 min | `<10m` |
| Good | +10 min | `10m` |
| Easy | +16 days | `16d` |

Where it's used: `loadSession` computes `previewSchedule` for every queued card at page load (`queries/session.ts:53`). `gradeCard` recomputes with `gradeState` at grade time (`actions/review.ts:42`). The tests in `tests/fsrs.test.ts:68-74` pin "preview equals graded result", which is what `enable_fuzz: false` buys.

## The junior view vs the senior view

**Junior:** "FSRS is a library, I call `next()` and save the result." The wrapper is plumbing, and the tests check that the plumbing round-trips (`fsrs.test.ts:39-58`).

**Senior:** wrapping a library you don't fully understand means **owning its behaviour at your boundaries**:

- **Learning steps are minutes, but the session is one static queue.** A card graded Again comes due in 1 minute, but `ReviewSession` gets its `cards` array once and walks it by `index`. Nothing re-inserts that card. The learner fails a card and doesn't see it again until they click "Check for more" or come back tomorrow. Anki re-queues learning cards inside the session. Recall's session skips FSRS's short-term steps entirely, so a scheduler detail becomes a product gap.
- **Labels lose information.** `intervalLabel` collapses 1 min and 5 min into `<10m` (`fsrs.ts:95`), so for new cards Again and Hard look identical.
- **Grading is not idempotent.** Applying Good twice at the same instant to a new card doesn't give "Good once". I ran it: the first Good gives Learning, due in 10 min. The second takes it to **Review, due in 4 days**. A double submit (entry 07) graduates a card the learner saw once.
- **Retention changes aren't retroactive.** Changing retention in Settings only affects the *next* grade of each card. Existing `due` dates stay put. With a new card graded Easy and then Good 20 days later (FSRS-5.0, which is what ts-fsrs 4.7.1 reports), retention 0.97 schedules the next review in `19d` and 0.70 in `10mo`. The setting has a big effect, but it takes a full review cycle to show.
- **Unchecked casts at the boundary.** `rowToFsrsCard` does `state: row.state as State` (`fsrs.ts:69`). A corrupt `state = 7` from the DB goes straight into the library. There's no `CHECK` constraint (entry 03).

A senior also watches the **dependency's roadmap**. `elapsed_days` is on the way out in newer ts-fsrs majors, and this schema stores it in two tables. A `^4` range protects against surprise majors. The migration still has to be planned.

## Decisions made here and why

- **FSRS over SM-2.** SM-2 is Anki's legacy algorithm, a fixed ease-factor multiplier. FSRS fits a memory model and has beaten SM-2 on the open-spaced-repetition benchmark. Rejected: writing FSRS by hand. The formulas are small, but the parameter defaults and edge handling are where the bugs live.
- **Persist the library's exact `Card` shape** (`PLAN-M1.md` §2: "exactly the ts-fsrs `Card` shape"), with `review_logs` in `ReviewLog` shape "enough for `FSRS.reschedule` and future parameter optimization". Recall keeps the raw material to personalise the 19 weights later, even though it uses the defaults today.
- **Fuzz off.** Fuzz spreads out due dates so cards learned together don't all come due on the same day. It was turned off so the button preview equals the result (`fsrs.ts:56`). The cost is review clumping, since all 14 cards of a lesson learned on one day stay loosely synchronised. The alternative was to keep fuzz and seed it deterministically from `cardId + reps`, so preview and grade still agree. ts-fsrs supports seed strategies (`GenSeedStrategyWithCardId` is exported).
- **Previews on the server at load time**, so the client bundle doesn't ship ts-fsrs. The cost is that the labels are as of page load.

## How I'd break it

1. **Fail a new card and wait for it.** Grade it Again (due in +1 min). Keep reviewing for 20 minutes. It never comes back in this session. Detect it: `SELECT count(*) FROM card_states WHERE state IN (1,3) AND due < now() - interval '1 hour'` shows a pile of overdue learning cards after each session.
2. **Double-grade a new card** (double-click, or two tabs). The second `gradeState` sees a Learning card with a 10-minute step and graduates it to Review with a multi-day interval. Detect it: `review_logs` shows two rows for the same `card_id` within a second.
3. **Drop `desired_retention` from 0.9 to 0.7 and expect a lighter day tomorrow.** Nothing changes until each card is next graded. Due counts stay high for weeks, and it looks like the setting is broken.
4. **Corrupt a state value** (`UPDATE card_states SET state = 5`). `rowToFsrsCard` passes it through, and ts-fsrs's behaviour on an unknown state is undefined for your purposes. The card may schedule oddly or throw inside `gradeCard`, which surfaces as a generic "Saving that grade failed".

## Exercises

1. ⭐ **Honest labels.** Make `intervalLabel` render `1m`, `5m`, `10m` below ten minutes. Update `tests/fsrs.test.ts:76-85`. *Accept:* the new-card preview shows four distinct labels.
2. ⭐ **Pin the non-idempotency.** Add a test: `gradeState(gradeState(new, Good, t).nextRow, Good, t)` produces `State.Review`. *Accept:* the test passes and its name says why it matters ("double submit graduates a learning card"). It becomes the regression test for entry 07's idempotency fix.
3. ⭐⭐ **In-session relearning.** `gradeCard` already returns `dueISO` and `state`. In `ReviewSession`, when a graded card's `state` is Learning/Relearning and `dueISO` is within 20 minutes, re-insert it into the local queue at the right position, and show it no earlier than its due time. *Accept:* manually, a card graded Again reappears after the next few cards. The logic lives in a pure helper in `src/lib/session.ts` with tests.
4. ⭐⭐⭐ **Workload simulator.** Write `scripts/simulate.ts` (pure, no DB) that runs 120 simulated days of 20 new cards/day with a fixed recall probability model at retention 0.8, 0.9 and 0.95, and prints reviews per day. *Accept:* a table in your journal and one sentence on what setting you'll actually use and why.

## Interview angle

- **"How does FSRS differ from SM-2?"** SM-2 multiplies the interval by a per-card ease factor that grades nudge. FSRS models each card's memory with stability and difficulty and picks the interval at which predicted recall hits the target retention. It needs the review history to optimise its weights, which is why Recall stores `review_logs` in the library's own log shape.
- **"How do you wrap a third-party algorithm safely?"** Keep a thin adapter module with no I/O (`lib/fsrs.ts`), test the round-trip mapping and the few behaviours you depend on (preview == grade), and validate inputs at the boundary. The adapter is also where you pin configuration choices like `enable_fuzz: false`, with a comment explaining why.
- **"What's a consequence of turning off fuzz?"** Cards learned together stay due together, so workload comes in waves. If previews must match, the better fix is deterministic fuzz seeded per card, not no fuzz.
- **"A user says 'I failed a card and never saw it again today'. Where do you look?"** At the session model, not the scheduler. The scheduler set `due` to +1 minute correctly, but the client queue is built once in `loadSession` and never re-queues learning cards. The fix is re-queuing in the client using the `dueISO` that `gradeCard` already returns.

## Further reading

- Jarrett Ye et al., "A Stochastic Shortest Path Algorithm for Optimizing Spaced Repetition Scheduling" (KDD 2022). The paper behind FSRS.
- open-spaced-repetition/fsrs4anki wiki, "The Algorithm" and "ABC of FSRS". The state machine and parameter meanings in plain language.
- ts-fsrs README and API docs (github.com/open-spaced-repetition/ts-fsrs). `repeat` vs `next`, `reschedule`, seed strategies.
- Piotr Wozniak, "SuperMemo 2 algorithm" (supermemo.com). The baseline FSRS was compared against.
