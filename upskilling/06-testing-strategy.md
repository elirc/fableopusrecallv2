# 06 — Testing strategy

> **Status on `main` (checked 2026-10-06).** The suite grew from 9 files / 108 tests to 26 files / 445 tests (`handoff/README.md`, "Verification on `main` at handoff"; `ls tests/*.test.ts | wc -l` prints `26`). New coverage that closes gaps named below: the auth boundary and middleware matcher (`tests/auth.test.ts`), settings (`settings.test.ts`), seed planning (`seed-plan.test.ts`), the all-zones DST property (`dates.test.ts:103-140`), negative streak gaps (`streak.test.ts:80`), and the migration SQL *as text* (`schema-migration.test.ts`). The core claim of this entry still holds: **no test runs SQL against a database**, `src/lib/actions/*` are still only tested through their pure helpers, and there's still no schema-drift check. Break 1 (flip `ne` to `eq` in the due query, now `queries/session.ts:78`) still passes every test.

## Context in this repo

At `676f189` the handoff reports `pnpm test -> 9 files, 108 tests passed`. The plan fixes the scope: "`tests/*.test.ts` — Vitest, pure-logic only" (`docs/PLAN-M1.md` §1), and the config matches:

```ts
// vitest.config.ts:4-11
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
```

What's covered: `fsrs`, `session` (`buildQueue`), `xp`, `streak`, `dates`, `dedup`, `review-thresholds`, `card-schema`, and **every seed file** through `tests/content.test.ts`:

```ts
// tests/content.test.ts:17-27
for (const file of files) {
  it(`${file} matches the seed schema`, () => {
    const raw = JSON.parse(readFileSync(join(seedDir, file), "utf8"));
    const result = seedFileSchema.safeParse(raw);
    ...
    const hashes = result.data.cards.map((c) => promptHash(cardHashInput(c)));
    expect(new Set(hashes).size, `duplicate prompts in ${file}`).toBe(hashes.length);
```

That test turns 769 hand-written cards into something CI checks: bad content fails the build the same way bad code does.

What's **not** covered, anywhere: `src/lib/actions/*` (every write path), `src/lib/queries/*` (every SQL query), `src/middleware.ts` and `src/lib/auth.ts` (the security boundary), `src/lib/settings.ts`, `scripts/seed.ts`, the migration SQL, and all React components. The handoff is candid about it: "Never exercised against Postgres."

## The junior view vs the senior view

**Junior:** "108 tests, all green, so it works." Coverage is a number to push up. When a test is hard to write, mock whatever is in the way.

**Senior:** asks **what the tests prove and what they can't**, and spends test effort where **likelihood × blast radius** is highest.

What these tests prove: the pure domain rules behave as specified *for the examples chosen*. What they can't prove:

- the migration applies (it has never run; entry 03 shows the migrator isn't transactional),
- the SQL in `loadSession` selects the right cards,
- `db.batch` is atomic in practice,
- the middleware gates the routes you think it gates (entry 02: `/login-history` isn't gated),
- the grade flow survives a double submit (entry 07).

Also, **example tests only find the bugs you imagined**. `tests/dates.test.ts:26-30` covers DST in Los Angeles, where the switch is at 02:00, and misses zones where DST starts at midnight (entry 05). `tests/streak.test.ts` covers gaps of 0, 1, 2 and more, but not negative gaps. A senior adds property-based tests for exactly these "all inputs" claims.

A senior also notices which tests are **specification** and which are **snapshots of the implementation**. `tests/xp.test.ts:5-10` asserts `xpForReview(1,1) === 3`. That's a snapshot of the formula `Math.round(10 * 0.25 * 1)`. It catches accidental edits, but it can't tell you the formula is right. `tests/fsrs.test.ts:68-74` ("preview matches what grading schedules") is a real specification: it encodes a *product promise* that the buttons tell the truth, and it would fail if someone turned fuzz back on.

## Decisions made here and why

- **Pure-logic-only unit tests for M1.** They're fast (under a second), need no infrastructure, and cover the parts with the most branching. This choice is *why* the architecture puts FSRS, streaks and queue-building in pure modules (entry 01). The rejected alternatives were end-to-end tests with Playwright against a live Neon DB (slow, flaky, and needs secrets in CI) and mocking Drizzle (brittle, and it tests the mock).
- **Content validated as tests** instead of only in `scripts/validate-content.ts`. The duplication is intentional: CI runs `pnpm test`, not the script.
- **Planned for M2:** `pipeline.mock.test.ts`, "full generate→dedup→review→load in mock mode against an in-memory stub of the DB layer (no Postgres in tests)" (`PLAN-M2-M4.md` "Test additions"). A deterministic fake LLM provider is what makes the pipeline testable at all (entry 08).
- **Accepted gap:** nothing tests the DB. That was a reasonable call for "get M1 standing". It stops being reasonable the moment `curate --apply` starts rewriting rows (M3).

## How I'd break it

1. **Break a query while every test stays green.** In `queries/session.ts:41`, change `ne(cardStates.state, State.New)` to `eq(...)`. The review queue fills with every new card, uncapped. All 108 tests pass, and nobody would notice before using the app.
2. **Break the migration.** Rename a column in `schema.ts` without running `pnpm db:generate`. Typecheck, lint, test and build all pass. Production fails on the first query. Detect it with a CI step that checks `drizzle-kit generate` produces no diff ("schema drift check").
3. **Let a vacuous test pass.** If `content/seed/` ended up empty (bad `.gitignore`, sparse checkout), the `for (const file of files)` loop generates zero tests. Only `has at least one seed file` (`content.test.ts:13-15`) catches it, and it's there because someone thought of this case. Look for others like it: a `for` over an empty list is a silent pass.
4. **Mock the thing under test.** A tempting M2 test mocks `anthropicGenerate` to return valid cards and asserts that the loader loads them. It proves nothing about retries, Zod failures or refusals, which are the parts that fail in reality. The mock should return *malformed* output first.

## Exercises

1. ⭐ **Coverage map.** Add `@vitest/coverage-v8`, run `pnpm vitest run --coverage`, and list every file under `src/lib` below 50%. *Accept:* the list is in your journal, each file with a note: "needs a test", "needs a DB to test", or "not worth testing, because...".
2. ⭐⭐ **Mutation testing on one module.** Run StrykerJS against `src/lib/streak.ts` only. *Accept:* the list of surviving mutants, plus tests added until none survive, or a written reason why a survivor is an equivalent mutant.
3. ⭐⭐ **Schema drift gate.** Add a `db:check-drift` script that runs `drizzle-kit generate` into a temp dir (or checks `git status --porcelain src/db/migrations`) and fails if anything is produced. *Accept:* changing a column name in `schema.ts` without generating makes the script fail.
4. ⭐⭐⭐ **Real-DB integration test with PGlite.** Add `@electric-sql/pglite`. Apply `0000_init.sql` and `0001_hardening.sql` to it (split on `--> statement-breakpoint`), then seed one lesson through `toCardRow` + `emptyStateRow`. To test grading, extract the body of `gradeCard` into `gradeCardWith(db, deps, input)`. PGlite's Drizzle driver (`drizzle-orm/pglite`) has `transaction` but not `batch`, so define a small `runAtomically(statements)` port with a neon-http implementation (`db.batch`) and a PGlite one (`db.transaction`). *Accept:* a test asserts that after one Good grade, `card_states.reps = 1`, one `review_logs` row exists, and `user_stats.xp = 10` for a difficulty-1 card. The port is a documented design change, not a test-only hack.
5. ⭐ **See a vacuous pass.** *Goal:* feel break 3 instead of reading about it. Write `scratch/vacuous.test.mjs` that builds a list of files from an empty directory and generates one `test()` per file, the same shape as `tests/content.test.ts`:

   ```js
   import { test } from "node:test";
   import assert from "node:assert/strict";
   import { mkdtempSync, readdirSync } from "node:fs";
   import { tmpdir } from "node:os";
   import { join } from "node:path";

   const dir = mkdtempSync(join(tmpdir(), "seed-"));
   const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
   for (const file of files) test(`${file} matches the schema`, () => assert.ok(false));
   ```

   **Check:** `node --test scratch/vacuous.test.mjs` exits 0 with `# pass 1` and `# fail 0`, even though the only assertion in the file would fail. The one "passing test" is the file itself, and no assertion ran. Now add the guard `tests/content.test.ts:14-16` uses, `test("has at least one seed file", () => assert.ok(files.length > 0));`, and confirm the run goes red (`# fail 1`, exit code 1). Then find one more loop-generated test in `tests/` and say whether it has the same guard.

## Interview angle

- **"How do you decide what to test?"** By risk: likelihood of a bug × cost if it ships. In Recall the highest-cost code is the grade write path and the auth gate. At M1 neither had a test while XP arithmetic had four. The refactor added matcher and auth tests first, which was the right order. The grade write path still has no test that runs its SQL, so an integration test for `gradeCard` is next.
- **"Mocks vs fakes vs real dependencies?"** Mock only at boundaries you don't own and can't run cheaply, such as the LLM APIs, and even there prefer a deterministic fake with realistic failure modes. For the database, run a real engine in-process (PGlite) or on an ephemeral branch, because SQL behaviour is exactly what a mock gets wrong.
- **"What's a test that looks useful but isn't?"** One that restates the implementation. `xpForReview(1,1) === 3` is the formula computed by hand. It guards against accidental edits but can't catch a wrong formula. Tests should encode promises, like "preview equals graded result", which would catch someone enabling fuzz.
- **"Your suite is green and prod is broken. What happened?"** Usually the untested layer: SQL, migrations, config, or the framework glue. The fix isn't more unit tests but a thin layer of integration tests at those seams, plus deploy-time checks like migration dry-runs and smoke tests.

## Further reading

- Kent C. Dodds, "Write tests. Not too many. Mostly integration." (blog). A counterweight to this repo's pure-only stance.
- Martin Fowler, "Mocks Aren't Stubs". The vocabulary for exercise 4's port.
- fast-check documentation, "Why property-based testing?". For the time-zone and dedup properties.
- PGlite docs (pglite.dev) and Drizzle's PGlite driver page. Real Postgres in-process for tests.
