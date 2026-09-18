# Recall

A single-user spaced-repetition web app for engineering knowledge. Cards (basic, multiple choice, cloze) are grouped into tracks → modules → lessons, scheduled with [FSRS](https://github.com/open-spaced-repetition/ts-fsrs), and reviewed in a keyboard-driven daily session with XP, levels and streaks.

Stack: Next.js 15 (App Router, server actions only), TypeScript, Tailwind v4, Drizzle ORM on Neon Postgres (HTTP driver), ts-fsrs, Zod, Vitest.

## Local setup

```bash
pnpm install
cp .env.example .env.local        # fill in DATABASE_URL, RECALL_SECRET, RECALL_TIMEZONE
pnpm db:migrate                   # applies src/db/migrations to the database
pnpm seed                         # loads content/seed/*.json (idempotent)
pnpm dev                          # http://localhost:3000 -> /login
```

`pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm build` all run without a database.

## Neon + Vercel deploy

1. Create a Neon project (https://console.neon.tech) and copy the connection string.
2. Apply migrations and seed from your machine:
   ```bash
   DATABASE_URL="postgresql://..." pnpm db:migrate
   DATABASE_URL="postgresql://..." pnpm seed
   ```
3. Deploy:
   ```bash
   pnpm dlx vercel link
   pnpm dlx vercel env add DATABASE_URL production
   pnpm dlx vercel env add RECALL_SECRET production
   pnpm dlx vercel env add RECALL_TIMEZONE production
   pnpm dlx vercel deploy --prod
   ```
4. Open the deployment, enter `RECALL_SECRET` at `/login`.

Rotating `RECALL_SECRET` invalidates every session cookie (the cookie is an HMAC of a constant keyed by the secret; see `docs/PLAN-M1.md` §3).

## Scripts

| Script                 | What it does                                                                 |
| ---------------------- | ---------------------------------------------------------------------------- |
| `pnpm dev`             | Next.js dev server                                                           |
| `pnpm build` / `start` | Production build / serve                                                     |
| `pnpm typecheck`       | `tsc --noEmit` over app, scripts and tests                                   |
| `pnpm lint`            | ESLint (next/core-web-vitals + typescript)                                   |
| `pnpm test`            | Vitest: pure logic + validates every `content/seed/*.json`                   |
| `pnpm db:generate`     | `drizzle-kit generate` – new migration from `src/db/schema.ts`               |
| `pnpm db:migrate`      | Apply committed migrations (`scripts/migrate.ts`)                            |
| `pnpm db:studio`       | Drizzle Studio                                                               |
| `pnpm seed`            | Validate + upsert seed content; skips cards already present (idempotent)     |
| `pnpm reset-progress --yes` | Delete review logs, reset all cards to New, zero XP/streak (keeps content) |
| `pnpm tsx scripts/validate-content.ts` | Validate seed files without a database                          |

## Layout

```
src/app/            login page + (app) group: dashboard, review, tracks, stats, settings
src/middleware.ts   secret gate (edge, Web Crypto HMAC cookie)
src/db/             Drizzle schema, lazy neon-http client, committed migrations
src/lib/            pure logic (fsrs wrapper, session queue, xp, streak, dates, dedup, card Zod schema)
src/lib/actions/    server actions (auth, review, flag, settings)
src/lib/queries/    server-side loaders for each page
src/components/     review session UI (client)
scripts/            tsx CLIs: migrate, seed, reset-progress, validate-content
content/seed/       hand-checked seed cards (JSON contract in docs/PLAN-M1.md)
tests/              Vitest, pure logic only
```

Design decisions and the roadmap live in `docs/PLAN-M1.md` and `docs/PLAN-M2-M4.md`.

## Review session keys

- `Space` / `Enter`: reveal (cloze: `Enter` in the textarea reveals, `Shift+Enter` newline)
- `A`–`D` or `1`–`4` before reveal: pick an MCQ choice
- `1`–`4` after reveal: Again / Hard / Good / Easy
- `F`: flag the card (never leaves the session)
