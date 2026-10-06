# 11 — Shipping, observability and ops

> **Status on `main` (checked 2026-10-06).** Still not deployed, and still no server-side logging: the only `console.*` calls under `src/lib` are the best-effort state-revert error in `gradeCard` (`src/lib/actions/review.ts:153`) and the LLM provider's default logger (`src/lib/llm/providers.ts:61`). There's no health route, no error tracker and no `.github/` workflow. What changed: migrations now run in one transaction (`scripts/migrate.ts`, `dd1b62b`), so "a failed migration leaves a half-applied schema" no longer holds. The Anki export landed (`79a4dc9`). A failed grade now shows a persistent Retry banner instead of a 3.5 s toast (`ReviewSession.tsx:172`), so break 3 is *visible* to the user but still leaves no server-side trace. `reset-progress` still accepts a bare `--yes` (`scripts/reset-progress.ts:10`).

## Context in this repo

M1 is "Code complete, not deployed" (`handoff/README.md`). The deploy plan is in `README.md` ("Neon + Vercel deploy"): create a Neon project, run `pnpm db:migrate` and `pnpm seed` **from your laptop** against the production `DATABASE_URL`, `vercel env add` three variables, then `vercel deploy --prod`.

What exists for operating it:

- **Fail-closed config.** The middleware returns 500 if `RECALL_SECRET` is missing (`src/middleware.ts:9-11`). `getDb()` throws a clear message if `DATABASE_URL` is missing (`src/db/index.ts:14-18`), lazily, so `next build` works without it.
- **All pages are dynamic** (`export const dynamic = "force-dynamic"` in each `(app)` page), so there's no stale cached data to reason about.
- **Destructive CLI with a guard.** `scripts/reset-progress.ts:9-13` refuses without `--yes`.
- **Offline export** (in progress): `scripts/export-anki.ts` / `src/lib/anki.ts`.

What doesn't exist: **any server-side logging**. There are no `console.*` calls in `src/lib/actions/*`, `src/lib/queries/*` or `src/middleware.ts`. The only runtime log is client-side:

```tsx
// src/components/review/ReviewSession.tsx:54-57
gradeCard(current.card.id, rating, durationMs).catch((err: unknown) => {
  console.error(err);
  setNotice("Saving that grade failed; it will not count. Check your connection.");
});
```

That goes to the *browser* console. In production, Next.js also redacts server-action error messages sent to the client (you get a digest, not the text), so even that log won't say *why*. There's also no error tracker, no health check, no metric, and no alert.

## The junior view vs the senior view

**Junior:** "Deployed = done." Monitoring is a dashboard you add when there are users. Migrations are a command you run when you remember.

**Senior:** shipping is a **process that has to be reversible**, and operations is about **answering "is it working, and if not, why" without the user telling you**. For Recall that means sizing the practice to the stakes, since it's one user, and still covering these:

- **Deploy order.** Migrations run from a laptop *before* code deploy, so every migration must be compatible with the *currently running* code (expand/contract, entry 03). At M1 the neon-http migrator wasn't transactional, so a failed migration left a half-applied schema (entry 03). `main` runs them in one transaction, but a migration that succeeds and is *wrong* still can't be undone. Rehearse on a Neon branch first.
- **Rollback asymmetry.** Vercel can roll code back instantly. The DB can't be rolled back: there are no down-migrations, and Neon's point-in-time restore/branching is the only undo. Plan code rollbacks to work against the *new* schema.
- **Know your signals.** For this app, the few that matter:
  - grade write failures (lost learning data),
  - `gradeCard` latency (four sequential Neon round trips, plus Neon cold start after scale-to-zero),
  - failed login attempts (entry 02: the sleep isn't a rate limit, and right now brute force leaves no trace),
  - invariant violations (orphan cards without `card_states`, entry 03),
  - daily due count (a backlog spiral is a product failure, not a crash).
- **Secret operations.** Rotating `RECALL_SECRET` is the only revocation (entry 02). The procedure: `vercel env rm/add`, redeploy (env changes need a new deployment), then log in again on every device. An open review tab then fails grades silently (entry 02, break 5). That belongs in a runbook, not in memory.
- **Backups of what matters.** Content can be rebuilt from `content/seed/` and `content/generated/`. **`review_logs` can't be rebuilt**: it's months of your memory data and the input to FSRS optimisation. Neon's restore window depends on plan tier. A periodic `pg_dump` of `review_logs` + `card_states` is cheap insurance.

## Decisions made here and why

- **Vercel + Neon serverless.** Zero ops, scale-to-zero, and cheap for one user. Rejected: a VPS with Postgres, which gives more control but means you own patching, backups and TLS. The cost of serverless: cold starts, no long-running jobs (hence the CLI-only pipeline), and HTTP DB round-trip latency on every query.
- **Migrate from the laptop, not in the build.** Running migrations in `next build` would couple every preview deploy to the production DB. Rejected for good reason. The cost is a manual step, which can be forgotten or run out of order.
- **Build without a DB** (lazy `getDb`, force-dynamic pages). CI and preview builds need no secrets.
- **Accepted, and should be revisited:** no logging or tracking in M1. For a personal app, "I'll notice" works until the first silent data loss. Grades failing into a 3.5 s toast is exactly that case.

## How I'd break it

1. **Deploy code before the migration.** A PR adds a `cards.source` column and a query that selects it. `vercel deploy --prod` runs first, and every page 500s until someone runs `pnpm db:migrate` against prod. Detect it: nothing does today, apart from the user seeing an error page.
2. **Neon cold start.** After a night idle, the compute scales to zero. The first `/review` load waits for compute wake-up on top of its sequential queries, and the first grade may time out on a flaky connection, which leads to the silent-failure path. Detect it with a server-side timing log around `loadSession` and `gradeCard`.
3. **Rotate the secret with a tab open.** Every grade after rotation throws `Not authenticated` (`guard.ts:10`). The user sees "Saving that grade failed" and keeps going. Detect it: server-side, you'd want an `auth.rejected` log with the action name. There's none today.
4. **Point the laptop at the wrong DB.** `scripts/lib/env.ts` loads `.env.local` then `.env`, and shell variables win over both (dotenv never overrides). With a stale `DATABASE_URL` exported in the shell from a prod session, `pnpm reset-progress --yes` wipes **production** progress. Detect it before it happens: print the DB host and ask for the host name as confirmation in destructive scripts.
5. **The Neon free tier runs out, or its restore window passes.** Review history older than the window can't be recovered after a bad `UPDATE`. Detect it: you won't. Prevent it with scheduled dumps.

## Exercises

1. ⭐ **Structured server logs.** Add `src/lib/log.ts` exporting `log(event: string, fields: Record<string, unknown>)` that writes one JSON line to stdout. Use it in `gradeCard` (`grade.ok` / `grade.error` with `cardId`, `rating`, `ms`), `login` (`login.failed` with a hash of the IP from `x-forwarded-for`), and `guard.ts` (`auth.rejected`). *Accept:* after a deploy, Vercel's log view shows these lines and can be filtered by `event`.
2. ⭐ **Destructive-script guard.** Still open on `main`: `grep -n -- '--yes' scripts/reset-progress.ts` shows the bare-flag check. Make `reset-progress.ts` print `new URL(DATABASE_URL).host` and require `--yes=<host>`. *Accept:* `--yes` alone refuses, `--yes=<correct host>` proceeds.
3. ⭐⭐ **Health and invariant endpoint.** Add `src/app/api/health/route.ts` that runs `select 1`, the orphan-card count (entry 03), and `count(*)` of due cards, and returns JSON. Decide whether it's gated. It has no dot and doesn't start with `login`, so the matcher gates it. Write down why that's right or wrong for an uptime checker. *Accept:* returns 200 with counts, and 503 if the DB query fails.
4. ⭐⭐⭐ **CI pipeline.** Add `.github/workflows/ci.yml`: install, `typecheck`, `lint`, `test`, `build`, the schema drift check (entry 06), and applying all migrations to a fresh Postgres service container (`postgres:17`). *Accept:* a PR that edits `schema.ts` without a migration goes red, and a PR with a broken migration goes red.

## Interview angle

- **"How do you deploy a schema change safely?"** Expand first: additive migration, compatible with the running code, rehearsed on a branch of prod. Then deploy the code that uses it, then contract in a later release. Code can be rolled back instantly and the schema can't, so every intermediate state must work with both the old and new code.
- **"What would you monitor for a small app?"** The few signals that map to user harm: failed writes, latency of the core action, auth failures, and invariant violations, plus one business metric (here, due backlog). A structured log line per event plus a couple of saved queries is enough to start, and dashboards come later.
- **"How do you handle secrets rotation?"** Have a written procedure: generate, set, redeploy, verify, revoke the old one. Know its user-facing effect in advance (here: every session logs out, and open tabs fail writes). Ideally the design supports overlap (accept old and new for a window), which Recall's single-secret HMAC doesn't.
- **"What's your backup strategy?"** Classify data by whether it can be rebuilt. Content is in git. Review history can't be rebuilt, so it gets scheduled dumps beyond the provider's restore window, and a restore you have actually tested.

## Further reading

- Google SRE Book, ch. 6 "Monitoring Distributed Systems". The four golden signals, scaled down.
- Neon docs, "Branching" and "Point-in-time restore". The DB undo button and its limits.
- Vercel docs, "Instant Rollback" and "Environment Variables". What a rollback does and doesn't include.
- Charity Majors et al., *Observability Engineering*, ch. 1–5. Structured events over ad-hoc logs.
