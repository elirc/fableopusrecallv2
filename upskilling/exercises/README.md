# Exercises index

Every exercise in `upskilling/`, grouped by difficulty. Full acceptance criteria are in the linked entry. Branch naming is `learn/<entry>-<slug>`. All exercises must leave `pnpm typecheck && pnpm lint && pnpm test` green unless the exercise says otherwise.

- ⭐: 30–60 min, one file or two, no schema change.
- ⭐⭐: an evening. Touches several layers or needs a design decision you have to write down.
- ⭐⭐⭐: a weekend. Needs a migration, a new dependency, or real infrastructure (Neon branch, API key, CI).

**Suggested first five** (highest value per hour, and each also fixes a real weakness): 05-1 DST fix, 05-2 negative gap, 02-3 matcher test, 03-2 self-healing seed, 07-1 idempotent grade.

## ⭐

| ID | Exercise | Entry | Fixes a real weakness? |
|---|---|---|---|
| 00-1 | Trace the grade request and its 4 round trips | [00](../00-how-to-read-this-codebase.md) | No (reading) |
| 00-2 | Invariant inventory (≥8, who enforces each) | [00](../00-how-to-read-this-codebase.md) | No (reading) |
| 01-1 | Move `getSettings` out of `lib/`, test `defaultSettings` | [01](../01-architecture-and-boundaries.md) | Yes: layering leak |
| 02-1 | Unit tests for `safeEqual`, `safeNextPath`, `sessionToken` | [02](../02-auth-gate-and-threat-modeling.md) | Yes: auth has no tests |
| 03-1 | `db:check` invariant script (orphans, MCQ answer drift) | [03](../03-data-modeling-and-migrations.md) | Yes: detection |
| 04-1 | Honest `intervalLabel` below 10 minutes | [04](../04-spaced-repetition-and-fsrs.md) | Yes: Again/Hard look identical |
| 04-2 | Test pinning "double grade graduates a learning card" | [04](../04-spaced-repetition-and-fsrs.md) | Yes: characterisation |
| 05-2 | Define and test negative streak gaps | [05](../05-time-timezones-and-streaks.md) | Yes: zone change resets streak |
| 05-3 | Read-time `displayStreak` on the dashboard | [05](../05-time-timezones-and-streaks.md) | Yes: stale streak shown |
| 06-1 | Coverage map of `src/lib` | [06](../06-testing-strategy.md) | No (analysis) |
| 07-2 | Refuse to grade non-active cards | [07](../07-server-actions-transactions-and-failure.md) | Yes |
| 08-1 | Operator-aware `normalizePrompt` | [08](../08-content-pipeline-and-llm-engineering.md) | Yes: `==`/`===` collide (pair with 12-4) |
| 09-1 | Write, run and review an agent prompt | [09](../09-agentic-engineering-orchestrating-agents.md) | Indirect |
| 10-1 | `e.repeat` guard and grade lock on MCQ | [10](../10-code-review-like-a-senior.md) | Yes: key-hold auto-grades |
| 11-1 | Structured server logs (`grade.*`, `login.failed`, `auth.rejected`) | [11](../11-shipping-observability-and-ops.md) | Yes: zero server logging |
| 11-2 | Host-confirming `--yes=<host>` on `reset-progress` | [11](../11-shipping-observability-and-ops.md) | Yes: wrong-DB wipe |
| 12-1 | Own the debt register with premises and triggers | [12](../12-refactoring-and-technical-debt.md) | Process |

## ⭐⭐

| ID | Exercise | Entry | Fixes a real weakness? |
|---|---|---|---|
| 00-3 | Status-filter audit, fix the dashboard total | [00](../00-how-to-read-this-codebase.md) | Yes |
| 01-2 | ESLint `no-restricted-imports` layering rules | [01](../01-architecture-and-boundaries.md) | Yes: unenforced boundary |
| 01-3 | Move `Rating` to its own module | [01](../01-architecture-and-boundaries.md) | Yes: dependency direction |
| 02-2 | Expiring v2 session token (no DB) | [02](../02-auth-gate-and-threat-modeling.md) | Yes: no server-side expiry |
| 02-3 | Matcher regression test, fix `login*` prefix | [02](../02-auth-gate-and-threat-modeling.md) | Yes: future routes ungated |
| 03-2 | Self-healing seed (repair missing `card_states`) | [03](../03-data-modeling-and-migrations.md) | Yes: orphan cards |
| 03-3 | CHECK constraints migration | [03](../03-data-modeling-and-migrations.md) | Yes |
| 04-3 | In-session relearning queue | [04](../04-spaced-repetition-and-fsrs.md) | Yes: failed cards never reappear |
| 05-1 | Failing DST test for America/Santiago, then fix | [05](../05-time-timezones-and-streaks.md) | Yes: 3 zone-days wrong in 2026 |
| 06-2 | Mutation testing on `streak.ts` | [06](../06-testing-strategy.md) | Test quality |
| 06-3 | Schema drift gate | [06](../06-testing-strategy.md) | Yes |
| 07-1 | Idempotent `gradeCard` (client review id + single CTE) | [07](../07-server-actions-transactions-and-failure.md) | Yes: race and double submit |
| 07-3 | Durable client grade queue with backoff (after 07-1) | [07](../07-server-actions-transactions-and-failure.md) | Yes: silent lost grades |
| 07-4 | Cut `gradeCard` from 4 round trips to 2 | [07](../07-server-actions-transactions-and-failure.md) | Latency |
| 08-2 | Labelled eval set for the reviewer model | [08](../08-content-pipeline-and-llm-engineering.md) | Measurement |
| 08-3 | Token/latency usage ledger per lesson | [08](../08-content-pipeline-and-llm-engineering.md) | Cost visibility |
| 09-2 | Adversarial review, you vs an agent, scored | [09](../09-agentic-engineering-orchestrating-agents.md) | Calibration |
| 09-3 | Land M2 as ≥5 commits that each pass the gates | [09](../09-agentic-engineering-orchestrating-agents.md) | Process |
| 10-2 | Write the M1 review (10–15 senior-format comments) | [10](../10-code-review-like-a-senior.md) | Finds new issues |
| 10-3 | Review the M2 landing as a PR | [10](../10-code-review-like-a-senior.md) | Yes |
| 11-3 | Health/invariant endpoint | [11](../11-shipping-observability-and-ops.md) | Detection |
| 12-2 | Two-hats `planGrade` extraction | [12](../12-refactoring-and-technical-debt.md) | Structure |
| 12-3 | Cache `Intl.DateTimeFormat`, with a benchmark | [12](../12-refactoring-and-technical-debt.md) | Perf |

## ⭐⭐⭐

| ID | Exercise | Entry | Fixes a real weakness? |
|---|---|---|---|
| 01-4 | Shared due/new SQL predicates | [01](../01-architecture-and-boundaries.md) | Drift risk |
| 02-4 | Sessions table with per-device revocation | [02](../02-auth-gate-and-threat-modeling.md) | CHALLENGE 2 |
| 03-4 | Index work with `EXPLAIN ANALYZE` evidence at 50k rows | [03](../03-data-modeling-and-migrations.md) | Maybe (prove it) |
| 04-4 | 120-day workload simulator across retentions | [04](../04-spaced-repetition-and-fsrs.md) | Informs a setting |
| 05-4 | Property test: every IANA zone × every day | [05](../05-time-timezones-and-streaks.md) | Yes |
| 06-4 | PGlite integration test for grading, via an atomic-write port | [06](../06-testing-strategy.md) | Yes: no DB tests |
| 08-4 | Self-review guard in the reviewer stage | [08](../08-content-pipeline-and-llm-engineering.md) | Correlated errors |
| 09-4 | `CLAUDE.md` + `pnpm verify` agent guardrails | [09](../09-agentic-engineering-orchestrating-agents.md) | Process |
| 10-4 | Calibrate your review against an agent's | [10](../10-code-review-like-a-senior.md) | Calibration |
| 11-4 | CI: gates + drift + migrations on a fresh Postgres | [11](../11-shipping-observability-and-ops.md) | Yes: no CI |
| 12-4 | `normalizePrompt` v2 + rehash script with collision report | [12](../12-refactoring-and-technical-debt.md) | Yes: compounding debt |

## Dependencies between exercises

- 07-3 (retry queue) **requires** 07-1 (idempotency). Retries without idempotency graduate cards early (entry 04).
- 08-1 (new normalisation) **requires** 12-4 (rehash), or a re-seed will insert duplicates.
- 06-4 (PGlite) makes 07-1's acceptance test possible, so do it first if you want a real test.
- 04-2 is the characterisation test that 07-1 and 12-2 lean on.
