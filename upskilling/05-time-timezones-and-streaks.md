# 05 — Time, time zones and streaks

> **Status on `main` (checked 2026-10-06).** Every exercise in this entry has landed on `main`, which makes it the best entry for comparing your work with a real fix.
>
> - **DST at midnight: fixed** in `3bd57d4`. After the two passes, `startOfLocalDayUTC` steps forward an hour at a time (at most 3) while the result's local day is still before `dayISO` (`src/lib/dates.ts:53-55`). `Intl.DateTimeFormat` is now cached per zone (`dates.ts:6-25`).
> - **Negative gaps: fixed** in `cd9c34c`. `applyActivity` returns the stats unchanged when `gap <= 0` (`src/lib/streak.ts:44`).
> - **Freeze week: changed.** The freeze is now charged to the ISO week of the **missed** day, not today (`missedDayWeek`, `streak.ts:32-35`). The W38/W39 example below now charges W38.
> - **Stale dashboard streak: fixed.** `effectiveStreak` (`streak.ts:72-78`) is what `loadDashboard` shows (`src/lib/queries/dashboard.ts:67-77`).
> - **All-zones property test: landed**, smarter than exercise 4 suggests. Instead of every day, `tests/dates.test.ts:103-140` bisects each zone's 2026 offset changes to the minute and checks the days around them.
> - **Still true:** break 3 (travel east spends the freeze) and break 5 (a future helper using the server's local zone).

## Context in this repo

Recall has two kinds of time, and the code mostly keeps them apart:

- **Instants** (`timestamptz`): `card_states.due`, `review_logs.review`, `last_review`. FSRS works only in instants.
- **Calendar days in the user's zone** (`"YYYY-MM-DD"` strings): `user_stats.last_activity_date` (`date`, `mode: "string"`, `schema.ts:154`), the new-card cap's "today", and the stats page's per-day buckets.

`src/lib/dates.ts` converts between the two with `Intl.DateTimeFormat`:

```ts
// src/lib/dates.ts:35-42
export function startOfLocalDayUTC(dayISO: string, tz: string): Date {
  const [y, m, d] = dayISO.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d);
  // Two passes handle a DST transition between the naive guess and the true midnight.
  let guess = naive - offsetAt(naive, tz);
  guess = naive - offsetAt(guess, tz);
  return new Date(guess);
}
```

`src/lib/streak.ts` works purely on day strings. `daysBetween` goes through `Date.UTC`, so DST never shifts a day count. `applyActivity` implements "consecutive day +1; exactly one missed day with this ISO week's freeze unused: +1 and use it up; otherwise reset":

```ts
// src/lib/streak.ts:42-49
if (gap === 1) {
  currentStreak = stats.currentStreak + 1;
} else if (gap === 2 && stats.freezeWeek !== week) {
  currentStreak = stats.currentStreak + 1;
  freezeWeek = week;
} else {
  currentStreak = 1;
}
```

Callers: `gradeCard` passes `localDayISO(now, s.timezone)` (`actions/review.ts:53`). `todayBounds` (`queries/today.ts:9-12`) turns "today" into a `[start, end)` instant range for `countIntroducedToday`, which enforces the new-card cap.

## The junior view vs the senior view

**Junior:** "Store UTC, convert on display." Then "today" is `new Date().toISOString().slice(0, 10)`, and a user in Los Angeles who reviews at 6 pm gets tomorrow's streak day.

**Senior:** "today" is a **business concept defined by a time zone that the user controls and can change**. The questions:

- *Does the day boundary exist?* Some zones jump from 23:59:59 straight to 01:00 (DST at midnight). There, "local midnight" isn't a real instant. I checked `startOfLocalDayUTC("2026-09-06", "America/Santiago")`. It returns `03:00Z`, which is **23:00 on Sept 5** local time, and `localDayISO` of the result is `2026-09-05`. I also ran the round-trip property over all 418 IANA zones × every day of 2026. Exactly **3 zone-days fail**: `America/Havana 2026-03-08`, `America/Santiago 2026-09-06` and `Atlantic/Azores 2026-03-29`, all zones where DST starts at midnight. On those days the "today" window starts an hour early. Reviews from the last hour of yesterday count against today's new-card cap. The tests only cover `America/Los_Angeles`, where DST moves at 02:00 (`tests/dates.test.ts:26-30`), so they can't catch this.
- *Can time go backwards?* Yes: the user changes zone in Settings. `applyActivity` treats any gap that isn't 0, 1 or 2 as a reset, and that includes **negative** gaps. I ran it: a 40-day streak with `lastActivityDate: "2026-09-18"` and today `"2026-09-17"` comes back as `currentStreak: 1`. Review in Tokyo in the morning, switch Settings to Los Angeles (where it's still yesterday), grade one card, and the streak is gone.
- *Is displayed state stale?* The dashboard shows `stats.currentStreak` exactly as stored (`queries/dashboard.ts:75`). The streak is only recomputed when you grade. Skip five days and the dashboard still says `40d` until your first review resets it to `1d`. Stored state isn't the same as current truth.
- *Whose week?* The freeze is charged to the week of **today**, not the week of the missed day. I checked: freeze already used in W38, miss Sunday 2026-09-20 (W38), review Monday 2026-09-21 (W39). The freeze applies and is charged to W39. So a W38 miss is covered by W39's allowance. That's defensible either way, but the plan ("1 freeze/ISO-week") doesn't say which, so the code decided without anyone noticing.

## Decisions made here and why

- **Calendar days as strings, instants as `timestamptz`.** This rules out the whole class of "day arithmetic through a DST hour" bugs in `streak.ts`. Rejected: storing `last_activity` as a timestamp and deriving the day each time, because then changing the zone would rewrite history.
- **IANA zone as a setting** (`lib/settings.ts:9`, validated with `isValidTimeZone`), defaulting to the `RECALL_TIMEZONE` env var and then `UTC` (`:21-28`). Rejected: detecting the browser zone per request. It's convenient, but travel would change "today" silently, which is exactly the negative-gap problem, only automatic.
- **No date library.** `Intl` in Node 20+ has the full tz database, and adding `date-fns-tz` or Luxon would be another dependency to learn and upgrade. The cost is the hand-rolled offset logic in `startOfLocalDayUTC`, which is exactly where the bug is. `Temporal` (`Temporal.ZonedDateTime.startOfDay()`) is the eventual correct tool.
- **One freeze per ISO week** (`handoff/README.md`: "1 freeze/ISO-week"). ISO weeks were picked because the key (`isoWeekKey`, `streak.ts:20-28`) is deterministic and has tests for the year-boundary cases (`tests/streak.test.ts:8-11`).

## How I'd break it

1. **Live in Santiago in September.** On 2026-09-06 `todayBounds` starts at 23:00 on Sept 5 local time. Introduce 20 new cards at 23:30 on Sept 5 and Sept 6's allowance is already used up. Detect it with the property test in exercise 1.
2. **Change time zone westward after reviewing.** The next grade sees a negative gap and resets the streak (reproduced above). Detect it: `user_stats.current_streak` drops to 1 while `review_logs` has an entry every day.
3. **Travel east and review twice.** In Berlin you review at 23:30 (local day D). You fly to Tokyo, change Settings, and review at 08:00 Tokyo, which is D+2 there. The gap is 2, so the freeze is used, although you never missed a day on your own calendar. Minor, but it's the mirror image of #2.
4. **Look at the dashboard after a break.** "Streak 40d" is shown for a streak that's already dead. That's a trust bug: the number is only fixed after the user does the thing the number was meant to encourage.
5. **Give the server a local zone.** Everything here uses explicit `tz` arguments, so this is safe *today*. But one `new Date().getDate()` in a future helper would behave differently locally (your laptop's zone) and on Vercel (UTC). Detect it by running tests under `TZ=Pacific/Kiritimati pnpm test`.

## Exercises

Exercises 1–4 are all *done on main* (`3bd57d4`, `cd9c34c`). Do them on a branch from `7c71283`, then diff against `main`. Exercise 5 needs no install.

1. ⭐⭐ **Write the failing DST test, then fix it.** In `tests/dates.test.ts`, add `startOfLocalDayUTC("2026-09-06", "America/Santiago")`: the result's `localDayISO` must be `2026-09-06` and `start - 1ms` must be `2026-09-05`. Watch it fail. Fix `startOfLocalDayUTC`: when the computed instant's local day is before `dayISO`, step forward to the first instant whose local day equals `dayISO`. Stepping by the offset difference works, and so does a binary search over the 3-hour window. *Accept:* the new test passes, and so do all existing date tests.
2. ⭐ **Define negative gaps.** Decide on the behaviour (recommended: `gap <= 0` is a same-day no-op that keeps `lastActivityDate` as the later day), write the test first in `tests/streak.test.ts`, then change `applyActivity`. *Accept:* a test named for the zone-change scenario.
3. ⭐ **Read-time streak.** Add a pure `displayStreak(stats, todayISO)` that returns 0 when the gap is over 2, or when it's exactly 2 and the freeze is used, and use it in `loadDashboard`. *Accept:* unit tests, plus the dashboard shows `0d` after a manual `UPDATE user_stats SET last_activity_date = current_date - 5`.
4. ⭐⭐⭐ **Property test across all zones.** Loop over `Intl.supportedValuesOf("timeZone")` × every day of 2026 and assert the round-trip property above. Keep it behind `RECALL_SLOW_TESTS=1` if it takes long. *Accept:* zero failures after exercise 1's fix. Before the fix you should see the same 3 zone-days listed above. If you see more, your harness is wrong or the tz database changed. Note that constructing `Intl.DateTimeFormat` per call makes a naive loop take minutes, so cache formatters per zone. (Even with `main`'s cache, every zone × every day of 2026 took about 75 s under Node 22, which is why the real test bisects instead.)
5. ⭐ **Watch the DST fix work, with Node alone.** *Goal:* reproduce the three bad zone-days on the old `dates.ts` and see them pass on the current one. `dates.ts` imports nothing, at either commit. In Git Bash: `mkdir -p scratch && git show 7c71283:src/lib/dates.ts > scratch/dates-old.ts`, then write `scratch/dates.test.mjs`:

   ```js
   import { test } from "node:test";
   import assert from "node:assert/strict";
   import * as now from "../src/lib/dates.ts";
   import * as old from "./dates-old.ts";

   const CASES = [["America/Santiago", "2026-09-06"], ["America/Havana", "2026-03-08"], ["Atlantic/Azores", "2026-03-29"]];

   for (const [tz, day] of CASES) {
     test(`${tz} ${day}: current startOfLocalDayUTC lands on the day`, () => {
       const start = now.startOfLocalDayUTC(day, tz);
       assert.equal(now.localDayISO(start, tz), day);
       assert.equal(now.localDayISO(new Date(start.getTime() - 1), tz), now.addDays(day, -1));
     });
     test(`${tz} ${day}: the 7c71283 version starts an hour early`, () => {
       const start = old.startOfLocalDayUTC(day, tz);
       assert.equal(old.localDayISO(start, tz), now.addDays(day, -1));
     });
   }
   ```

   **Check:** `node --experimental-strip-types --test scratch/dates.test.mjs` reports `# pass 6`. Then explain in one sentence why the fix loops "at most 3" times and not until the day matches.

## Interview angle

- **"How do you store dates?"** Instants as `timestamptz`, business days as `date` or ISO strings, and the zone that maps between them as explicit data. Never infer "today" from the server clock. In Recall, FSRS due dates are instants, while streaks and the daily cap are calendar days in the user's configured IANA zone.
- **"What breaks around DST?"** Day-length assumptions (`+ 86_400_000`), nonexistent local times (DST at midnight means there's no 00:00), and ambiguous ones (the repeated hour when clocks go back). Recall's streak math avoids the first because it does all day arithmetic on UTC-anchored dates. Its first `startOfLocalDayUTC` missed the second for zones like America/Santiago, and a property test over every zone is what pinned the fix.
- **"A user changes their time zone. What should happen to their streak?"** That's a product decision to write down, not something to leave to whatever the code happens to do. I'd never let a zone change reset a streak: treat backwards movement as the same day, and accept that a user could game one extra day, because trust matters more than stopping that.
- **"How do you test time-dependent code?"** Push `now` and `tz` to the edges and pass them in. Every function in `dates.ts` and `streak.ts` takes them as arguments, which is why they can be tested without fake timers. Then add property tests over many zones, because example-based tests only find the edge cases you already know about.

## Further reading

- TC39 Temporal proposal docs (tc39.es/proposal-temporal), `ZonedDateTime.startOfDay()` and the disambiguation options. The correct model for this problem.
- IANA Time Zone Database, "Theory and pragmatics of the tz code and data". Why zones change and what they cover.
- Zach Holman, "UTC is enough for everyone… right?" (2019 essay). A tour of time bugs like the ones above.
- MDN, `Intl.DateTimeFormat.prototype.formatToParts`. The primitive `partsIn` is built on.
