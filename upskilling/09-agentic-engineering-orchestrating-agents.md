# 09 — Agentic engineering: orchestrating agents

> **Status on `main` (checked 2026-10-06).** The history below stops at `7c71283`. What happened next is a good case study of this entry's advice being taken:
>
> - **Adversarial review happened.** Two independent reviews of M1 (`docs/reviews/2026-09-23-opus.md`, `2026-09-23-fable.md`) were merged with this curriculum's findings into `docs/PLAN-REFACTOR.md`, whose finding IDs (O#, F#, U#) trace every fix back to a reviewer.
> - **Parallel work moved to disjoint files and worktrees.** `PLAN-REFACTOR.md` gives each workstream (R1–R3) an explicit file list and says "touch only your files". The work came back as branch merges (`git log --merges` shows six, including `2bac680`, `5ff729a`, `0b60b1b`).
> - **Mega-commits didn't fully stop.** M2 landed as one 29-file, 3,861-insertion commit (`4e5cc5b`), so exercise 3 can no longer be done as written.
> - **Trailers changed.** "Every commit carries `Claude Fable 5.1`" was true at `7c71283`. On `main`, 28 commits carry Fable 5.1 and 24 carry `Claude Opus 5.5`.
> - The handoff quotes below come from the version of `handoff/README.md` at `2f9fbea` (`git show 2f9fbea:handoff/README.md`). The current handoff was rewritten on 2026-09-24 and no longer contains them.

## Context in this repo

Agents wrote this repo. A human set direction and reviews. The git history and the `handoff/` folder show how:

```
dc1c56c 2026-09-11 15:02  docs: M1 plan and LEARNING.md scaffold
acd58a9 2026-09-11 15:05  docs: M2-M4 plan (pipeline, curate, meta-track, export)
8727dd4 2026-09-17 21:00  content: seed track 6 ...   (5 content commits in 3 minutes:
a068378 2026-09-17 21:00  content: seed track 4 ...    parallel authoring agents, one per track)
df26513 2026-09-17 21:02  content: seed track 5 ...
951e413 2026-09-17 21:03  content: seed track 3 ...
cd624f8 2026-09-17 21:03  content: seed tracks 1-2 ...
676f189 2026-09-17 21:07  feat(m1): ... (70 files, 9,991 insertions)
2f9fbea 2026-09-17 21:08  docs: handoff folder for the next session
7c71283 2026-09-23 13:07  docs: content authoring rules
```

Every commit carries `Co-Authored-By: Claude Fable 5.1`. The protocol, from `handoff/README.md`:

> Fable plans/reviews/orchestrates, Opus (or Fable when speed matters) implements via subagents, small conventional commits per feature, never skip tests, `next build` must pass before deploy.

The tools the protocol relies on:

- **Plans as contracts.** `docs/PLAN-M1.md` opens with "approved under the autonomy mandate ('use your best judgement, don't ask')" and marks the uncertain decisions **CHALLENGE** (`:84-88`).
- **Self-contained agent prompts.** `handoff/NEXT-AGENT-PROMPT.md` gives each agent a read list, exact deliverables, "Do not commit; the orchestrator commits", a quality bar ("`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` all pass"), and a required report ("deviations from the plan and why, exact final output of the gates").
- **Gates.** The four commands above. `tests/content.test.ts` makes content agents subject to the same gate as code agents.
- **Uncertainty reporting.** "Each authoring agent listed the facts it was least sure of; the orchestrator spot-checked them and found none wrong" (`handoff/README.md`, "Seed content").
- **The human keeps the learning.** `LEARNING.md` is human-only: "Agents prompt me to add an entry after each feature; they don't write entries for me."

The protocol's recorded failures, in its own words:

- "The scaffold agent's final report never arrived (its session was interrupted twice)... nobody has read every file line by line."
- The uncertainty lists "are in the git history of this conversation, not in the repo".
- M1 landed as **one** 70-file commit, despite "small conventional commits per feature".

## The junior view vs the senior view

**Junior (with agents):** writes "build the M2 pipeline" and accepts the result when the tests pass. Reviews by skimming the diff. Treats "108 tests pass" in the agent's report as a fact. Runs five agents in one working tree because it's faster.

**Senior (with agents):** the job moves from *writing code* to **writing specs, designing gates, and reviewing by risk**. Agents are fast, confident contributors who will satisfy the letter of the acceptance criteria. So:

- **Specs name the decisions, not just the features.** The M2 prompt pins model ids, retry policy, artefact paths and the mock provider, and it says *what to do on a surprise* ("if `zodOutputFormat` requires Zod 4, upgrade `zod` and fix the fallout rather than adding a second schema library"). Anything left unstated, the agent will decide for you.
- **Gates are cheap, mechanical and non-negotiable**, and they don't prove the things entry 06 lists. A senior knows which risks the gates don't cover and reviews *those* by hand: SQL, auth, migrations, concurrency.
- **Verify claims, don't relay them.** Re-run the gates yourself. An interrupted agent's report never arriving is a *signal*: that code gets a line-by-line review before anything is built on it.
- **Parallelise on disjoint files.** The content agents were a good split (one track each, one directory, a shared schema contract). By contrast, as this entry was written, several agents were changing the *same* working tree: the M2 pipeline agent (which also bumps `zod` 3 → 4 in `package.json` and refactors `scripts/lib/content.ts`), the Anki export agent (also editing `package.json`, `.gitignore`, `README.md`), content agents adding `content/seed/2-*` files, and this curriculum. Shared files like `package.json`, `pnpm-lock.yaml` and `README.md` are merge-conflict and "whose change broke the gate?" territory. Use git worktrees (one per agent) or strict file ownership.
- **Commits are checkpoints.** A 9,991-line commit can't be bisected, partially reverted, or reviewed in one sitting.
- **Adversarial review.** A separate agent, prompted to *find faults* and without the implementer's context, catches what the implementer rationalised. The handoff's own first recommendation is a `/code-review` pass on the M1 commit.
- **Keep the design and the learning yourself.** CHALLENGE markers and human-only `LEARNING.md` exist so the human can still debug the system.

## Decisions made here and why

- **Plan → implement → review, with different models in different roles.** The planner/reviewer (Fable) is kept separate from the implementers (Opus) so the reviewer isn't grading its own work. That's the same reasoning as the M2 reviewer (entry 08).
- **Autonomy mandate with CHALLENGE escape hatches.** Rejected: asking the human about every decision (slow) or no human checkpoints at all (drift). CHALLENGE is the compromise: decide, but flag it.
- **Content as parallel, schema-gated work.** A shared Zod contract plus `content.test.ts` made 55 lessons across six agents safe to merge without reading every card.
- **Rules made explicit after the fact.** `content/AUTHORING.md` (Sep 23) turns the rules that lived in agent prompts into a repo document. Prompts are temporary and repo docs persist.

## How I'd break it

1. **An agent "fixes" a red gate by weakening the test.** A failing `expect(...).toBe(6)` becomes `toBeGreaterThan(0)`, or a test gets `.skip`. Every gate is green and the regression ships. Detect it: review every diff under `tests/` first, and flag any assertion that got weaker.
2. **An API that doesn't exist.** The M2 prompt anticipates this ("Check the installed SDK version's types before writing; ... if `beta.messages.parse` does not exist in the installed SDK..."). Without that line, an agent writes a plausible call that type-checks through an `any` and fails at runtime with a real key. The mock-mode tests would never exercise it.
3. **Concurrent agents break each other's gates.** The pipeline agent bumps Zod to v4. The Anki agent, running `pnpm test` at the same moment in the same tree, sees failures from someone else's half-finished migration and "fixes" them. Detect it: any agent touching files outside its declared ownership. Prevent it: worktree isolation.
4. **Lost uncertainty, and unchecked certainty.** The content agents' "least sure" lists live only in the chat, not in the repo (for example `content/review-notes/<track>.md`). The deeper gap: 769 cards passed schema validation, which says nothing about truth, and the only truth checks were spot checks of *self-reported* uncertainty. The facts an agent is wrongly sure of never get checked.

## Exercises

1. ⭐ **Write a prompt, run it, review it.** Write an agent prompt for entry 07's exercise 1 (idempotent `gradeCard`) in the style of `handoff/NEXT-AGENT-PROMPT.md`: read list, deliverables, non-goals, acceptance criteria, required report. Run it in a worktree. *Accept:* your journal lists every place the agent deviated from the prompt, and whether each deviation was a prompt gap or an agent error.
2. ⭐⭐ **Adversarial review, measured.** Before reading entry 10, write your own bug list for `src/lib/actions/review.ts` + `src/components/review/ReviewSession.tsx`. Then run an independent reviewer agent told only "find correctness and concurrency bugs; cite lines; no style". *Accept:* a table of true positives, false positives and misses for both you and the agent.
3. ⭐⭐ **Commit hygiene on M2, after the fact.** M2 already landed as one commit, `4e5cc5b`. *Goal:* show how it should have been split. Run `git show --stat 4e5cc5b` and group its 29 files into at least 5 commits (for example schemas, prompts+tests, providers+mock, scripts, specs) where each group could compile and test on its own. *Check:* for each group, list which other groups it imports from (`grep -n "^import" <file>`), and confirm no group depends on a later one. If you want the full version, replay it on a branch from `4e5cc5b^` and run `git rebase --exec "pnpm typecheck && pnpm test" 4e5cc5b^`.
4. ⭐⭐⭐ **Agent guardrails in the repo.** Add a `CLAUDE.md` with the handoff's conventions (layering, the single card contract, `node:crypto` rules, commit trailer), a `pnpm verify` script chaining all four gates, and a rule that edits under `tests/` must be listed separately in the agent's report. *Accept:* a fresh agent session, given only "add a `suspended` card status", follows the layering and reports its test edits without being told.

## Interview angle

- **"How do you use coding agents without quality dropping?"** Spec precisely (decisions, non-goals, surprises), gate mechanically (typecheck, lint, tests, build), review by risk (auth, SQL, concurrency, migrations by hand), and keep commits small enough to bisect. In this repo the gates caught schema and type errors across 769 cards and ~2k lines, and they couldn't catch the matcher gap or the double-grade race. Those were found by reviews that went looking for them: this curriculum and two adversarial review agents (`docs/reviews/`).
- **"How do you review AI-generated code differently?"** Assume it's locally plausible and globally unexamined. Check assumptions at the edges: that the API really exists, that the invariants hold across files, that no assertions got weaker in tests. Weight review toward what the agent couldn't run, like real databases and real keys.
- **"When wouldn't you delegate?"** Decisions that are hard to reverse or that define the system's shape: the data model, auth, public contracts. There, I'd have the agent draft options with trade-offs, and then I decide. The PLAN docs' CHALLENGE markers are that boundary made explicit.
- **"How do you run agents in parallel safely?"** Partition by files or directories, share contracts through schemas and types, isolate working trees, and merge through the same gates. The parallel content agents here worked because each owned one directory prefix and a Zod contract stood between them.

## Further reading

- Anthropic, "Building effective agents" (2024 engineering post). Orchestrator-worker and evaluator-optimizer patterns, which this repo's protocol instantiates.
- Anthropic docs, "Claude Code best practices" and "Common workflows: git worktrees". Parallel sessions and isolation.
- Google, "Code Review Developer Guide" (google.github.io/eng-practices). The reviewer standard to hold agent diffs to.
- Fred Brooks, "No Silver Bullet" (1986). Why specification and design remain the hard part when coding gets cheap.
