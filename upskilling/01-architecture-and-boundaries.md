# 01 — Architecture and boundaries

> **Status on `main` (checked 2026-10-06).** Both boundary leaks are still there. `getSettings` is still in `src/lib/settings.ts:67-70`, and `grep -l getDb src/lib/*.ts` still prints `src/lib/settings.ts`. The pure half is now tested, though: R1 split out `resolveSettings` (`settings.ts:55-65`, per-key fallback) and added `tests/settings.test.ts`. `Rating` still lives in `src/lib/xp.ts:1`, and `eslint.config.mjs` has no `no-restricted-imports` rule. Break 4 is half-fixed: `src/lib/queries/predicates.ts` is shared by `dashboard.ts`, `stats.ts` and `tracks.ts`, but `queries/session.ts:74,78` still writes its own `eq(cards.status, "active")`.

## Context in this repo

Recall is a Next.js 15 App Router app with **server actions only** (no route handlers), Drizzle on Neon's **HTTP** driver, and pure TypeScript modules for everything that can be pure. The layering rule is written in `handoff/README.md` ("Conventions"):

> Pure logic lives in `src/lib/*` with no DB imports so it stays unit-testable. DB access only in `src/lib/queries/*`, `src/lib/actions/*`, and `scripts/*`.

The layers as they exist:

| Layer | Files | Allowed I/O |
|---|---|---|
| Pure domain | `lib/fsrs.ts`, `lib/session.ts`, `lib/xp.ts`, `lib/streak.ts`, `lib/dates.ts`, `lib/dedup.ts`, `lib/review-thresholds.ts`, `lib/cards/schema.ts` | none (dedup uses `node:crypto`) |
| Reads | `lib/queries/*.ts` | DB |
| Writes | `lib/actions/*.ts` (`"use server"`) | DB, cookies |
| Edge gate | `middleware.ts`, `lib/auth.ts` | Web Crypto only |
| CLI | `scripts/*.ts` | DB, filesystem |
| UI | `app/**`, `components/review/*` | calls actions |

The DB client is built lazily so the build doesn't need a database:

```ts
// src/db/index.ts:11-20
export function getDb(): Db {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. ...");
  }
  cached = drizzle(neon(url), { schema });
  return cached;
}
```

Two places where the boundaries leak:

- `src/lib/settings.ts:30-41` has `getSettings()`, which calls `getDb()`. That's DB access inside a file that sits among the pure modules. The Zod schema (`settingsSchema`) and `defaultSettings` are pure, and the loader is not.
- `src/lib/cards/constants.ts` exists only because `src/lib/cards/schema.ts:3` imports `promptHash` from `lib/dedup.ts`, which imports `node:crypto`. The client component `ClozeCard.tsx:2` needs `BLANK`, and importing it from `schema.ts` would pull `node:crypto` into the browser bundle. The split works, but nothing enforces it.

Smaller smell: `Rating` (the 1–4 grade type) is defined in `lib/xp.ts:1`, and `lib/fsrs.ts:12`, `lib/session.ts:2` and `GradeBar.tsx` all import it from there. The scheduling module depends on the gamification module for a core domain type.

## The junior view vs the senior view

**Junior:** "Folders are organisation. Put the function wherever it's first needed." `getSettings` went next to `settingsSchema` because they're about the same topic.

**Senior:** boundaries are about **what can be tested, what can be deployed where, and what changes together**.

- *Testability:* every file in the pure layer is covered by Vitest with no mocks (`tests/*.test.ts`). `settings.ts` has no tests, because the pure parts sit in a file whose other half needs a database.
- *Runtime placement:* the middleware runs on the edge, where `node:crypto` isn't available (`PLAN-M1.md:56`, failure mode (e)). `lib/auth.ts` therefore uses `crypto.subtle`, and `lib/dedup.ts` uses `node:crypto` and must never be imported by the middleware or a client component. The runtime is part of each module's type, even though TypeScript doesn't check it.
- *Change coupling:* `card_states` is separate from `cards` (`schema.ts:100-101`) so content can be rewritten without touching learning state. That's a boundary drawn around how often each thing changes.

A senior also asks what the boundary costs: one extra join on every session load (`session.ts:32`), plus four sequential HTTP round trips in `gradeCard` because every DB call over neon-http is its own request.

## Decisions made here and why

- **Server actions instead of route handlers or tRPC.** One user and one client, so a typed RPC with no API surface to version was enough. The cost: actions are public POST endpoints that are easy to forget about (entry 02), and they have no built-in idempotency (entry 07).
- **neon-http instead of a pooled TCP/WebSocket driver.** Serverless functions opening TCP connections can exhaust Postgres connections, and HTTP gives you a stateless request per query. The cost: no interactive transactions. Drizzle's `NeonHttpSession.transaction` throws `"No transactions support in neon-http driver"` (`node_modules/drizzle-orm/neon-http/session.js:138`). Hence `db.batch`, documented at `review.ts:56-57`.
- **The LLM pipeline is CLI-only** (`PLAN-M2-M4.md` §M2, `handoff/README.md` step 5: "CLI runs locally, never on Vercel"). API keys and long-running jobs stay off the web tier, so the deployed attack surface doesn't include them.
- **Rejected:** a monolithic `lib/db.ts` with all queries. Splitting per page (`queries/dashboard.ts`, `queries/session.ts`, ...) keeps each loader readable, at the cost of some duplication. The "active + due" predicate appears in both `dashboard.ts:38` and `session.ts:41`.

## How I'd break it

1. **Import `cardSchema` from a client component.** Add `import { cardSchema } from "@/lib/cards/schema"` to `ClozeCard.tsx`. The build fails or bloats, because `node:crypto` comes in through `dedup.ts`. You'd see it in `pnpm build`, and that's the only guard.
2. **Call `getSettings()` from the middleware** to make the timezone available at the edge. It imports `@/db`, which imports `@neondatabase/serverless`, so every request now waits on a DB round trip before auth resolves, and a DB outage takes down the login gate too. Detect it by comparing the middleware bundle size in `next build` output (34 kB at `676f189`, per the handoff).
3. **Switch `review.ts` to `db.transaction(...)`** because "transactions are the right tool". It type-checks. At runtime every grade throws. The only guard would be an integration test against Neon, and there isn't one.
4. **Duplicated predicates drift.** Someone adds `status = 'active'` handling for a new `suspended` status in `session.ts:41` but not `dashboard.ts:38`. The dashboard's due count stops matching the review queue. That's detectable only by a user noticing "12 due" on the dashboard and 9 cards in the session.

## Exercises

1. ⭐ **Fix the layering leak.** Move `getSettings` into `src/lib/queries/settings.ts`, keep `settingsSchema`/`defaultSettings`/`SETTING_KEYS` pure in `src/lib/settings.ts`, and add `tests/settings.test.ts` covering `defaultSettings()` with and without a valid `RECALL_TIMEZONE`. *Accept:* `grep -l getDb src/lib/*.ts` returns nothing, and all gates are green.
2. ⭐⭐ **Enforce the boundary mechanically.** Add ESLint `no-restricted-imports` overrides in `eslint.config.mjs`: files under `src/components/**` may not import `@/db*`, `@/lib/dedup` or `@/lib/cards/schema`, and `src/middleware.ts` may not import `@/db*`. *Accept:* temporarily adding a forbidden import makes `pnpm lint` fail with your message, and removing it makes lint pass.
3. ⭐⭐ **Move `Rating` to its own domain module** (`src/lib/rating.ts`) and update imports. *Accept:* `lib/fsrs.ts` no longer imports from `lib/xp.ts`, and there are no behaviour changes (tests unchanged and green).
4. ⭐⭐⭐ **Finish sharing the predicates.** `predicates.ts` exists on `main` (`298d261`), but `session.ts` doesn't use it. Make `loadSession` build its due and new filters from the same helpers. *Accept:* `grep -n 'cards.status' src/lib/queries/session.ts` prints nothing, `tests/predicates.test.ts` covers the helper you added, and you can write a sentence explaining why the SQL predicate is safe to share while `buildQueue` stays pure.

## Interview angle

- **"How do you decide where business logic lives?"** Anything that can be a pure function of its inputs goes in a module with no I/O, so it can be tested without mocks. In Recall, FSRS grading, streaks, XP and queue building are all pure, and the action only orchestrates I/O around them. The one exception, `getSettings` in `lib/settings.ts`, is also the one piece of settings logic with no tests.
- **"Server actions vs API routes?"** Actions give typed RPC with no API layer, which suits a single client. But they are still public HTTP endpoints, need their own auth checks (`assertAuthenticated`), and have no idempotency. With a second client, such as a mobile app, I'd put route handlers or a typed API in front of the same query/action functions.
- **"Why an HTTP DB driver in serverless?"** Short-lived functions and TCP connection pools don't mix well without a pooler. HTTP makes each query stateless. The trade-off is no interactive transactions, so all writes must be planned as a single batch up front. The reads needed to compute the batch happen outside it, and that's a race window.
- **"How do you enforce architecture?"** With lint rules and dependency checks in CI, not wiki pages. The `constants.ts` split here depends on everyone remembering it, and a `no-restricted-imports` rule turns that into a build failure.

## Further reading

- Gary Bernhardt, "Boundaries" (talk, 2012). Functional core, imperative shell, which is exactly the `lib/*` vs `actions/*` split.
- Next.js docs, "Edge and Node.js Runtimes". What middleware can and can't import.
- Neon docs, "Neon serverless driver", section on HTTP vs WebSocket and `transaction()`. The source for the `db.batch` constraint.
- Drizzle docs, "Batch API". The semantics `review.ts` relies on.
