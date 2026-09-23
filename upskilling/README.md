# upskilling/

A curriculum built out of this repo. Every entry points at real files in Recall, the decisions made in `docs/PLAN-M1.md` and `docs/PLAN-M2-M4.md`, and the weak spots in the code as it stands. No generic advice here. If a lesson can't be checked by opening a file, it's been left out.

The goal is to move from "I can build features" to "I can own a system": predict how it fails, choose between trade-offs on purpose, review other people's (and agents') code for what matters, and point agents at work without losing control of quality.

## How to use it

- **Cadence:** one numbered entry a week, 30–60 minutes per sitting. Entry 00 comes first. After that, 01–07 go in order (each builds on the previous one) and 08–12 in any order.
- **Per entry:**
  1. Read "Context in this repo" with the cited files open beside it. Don't trust the quotes. Check them.
  2. Before reading "How I'd break it", spend 5 minutes writing your own failure list. Then compare.
  3. Do **one** exercise. Do a ⭐⭐⭐ one only when you have a free evening.
  4. Answer the interview questions out loud, without looking, before you read the answers.
  5. Write a journal entry using `journal-template.md` (save as `upskilling/journal/YYYY-MM-DD-<topic>.md`).
- **Relation to `LEARNING.md`:** `LEARNING.md` holds three lines per feature (what / why / how I'd break it). The journal is the longer working-out. When a journal entry changes your mind about something, add a line to `LEARNING.md`.
- **Exercises land as real branches.** Name them `learn/<entry>-<slug>`. A passing exercise meets its acceptance criteria and keeps `pnpm typecheck && pnpm lint && pnpm test` green. Most exercises are also good refactor PRs. Merge them if they hold up in review.

## Line references

All `path:line` references are pinned to commit **`7c71283`**, the last commit when this folder was written. Code is still landing, and the Zod 4 upgrade and M2 pipeline will shift line numbers. If a reference has drifted, run `git show 7c71283:<path> | sed -n '<from>,<to>p'`. The idea still applies after the move.

## Entries

| # | Entry | Core question |
|---|---|---|
| 00 | [How to read this codebase](00-how-to-read-this-codebase.md) | Where do I start, and what do I trace? |
| 01 | [Architecture and boundaries](01-architecture-and-boundaries.md) | What may import what, and why does it matter? |
| 02 | [Auth gate and threat modeling](02-auth-gate-and-threat-modeling.md) | What exactly is the security claim? |
| 03 | [Data modeling and migrations](03-data-modeling-and-migrations.md) | Which invariants live in the DB, and which only in hope? |
| 04 | [Spaced repetition and FSRS](04-spaced-repetition-and-fsrs.md) | How do you wrap a library you don't fully understand? |
| 05 | [Time, time zones and streaks](05-time-timezones-and-streaks.md) | What is "today"? |
| 06 | [Testing strategy](06-testing-strategy.md) | What do 108 green tests *not* prove? |
| 07 | [Server actions, transactions and failure](07-server-actions-transactions-and-failure.md) | What happens when the write fails, or happens twice? |
| 08 | [Content pipeline and LLM engineering](08-content-pipeline-and-llm-engineering.md) | How do you make non-deterministic output trustworthy? |
| 09 | [Agentic engineering: orchestrating agents](09-agentic-engineering-orchestrating-agents.md) | What does a senior do when agents write the code? |
| 10 | [Code review like a senior](10-code-review-like-a-senior.md) | What do you look for, and in what order? |
| 11 | [Shipping, observability and ops](11-shipping-observability-and-ops.md) | How will you know it's broken in production? |
| 12 | [Refactoring and technical debt](12-refactoring-and-technical-debt.md) | Which debt do you pay first? |

Exercises are indexed in [`exercises/README.md`](exercises/README.md).

## Senior-skills map

| Skill | What "senior" means here | Where it's practised |
|---|---|---|
| System decomposition | Put boundaries where change is likely. Keep pure logic apart from I/O | 00, 01, 12 |
| Threat modeling | State the security claim, then list what breaks it | 02, 10 |
| Data modeling | Put invariants in constraints. Plan migrations as deploys | 03, 07 |
| Domain depth | Understand the library you wrap (FSRS) well enough to test its edges | 04 |
| Correctness under time | Know the difference between instants and calendar days, and the DST edges | 05 |
| Test design | Test the risky parts. Know what is untested | 06 |
| Failure handling | Idempotency, atomicity, retries, partial failure | 07, 11 |
| LLM engineering | Structured output, verification, cost control, provenance | 08 |
| Agent orchestration | Write specs, gates and adversarial review. Keep ownership of design | 09 |
| Code review | Rank findings by blast radius. Critique the design, not the style | 10 |
| Operations | Deploy, observe, roll back, rotate secrets | 11 |
| Debt management | Name debt, price it, schedule it | 12 |
