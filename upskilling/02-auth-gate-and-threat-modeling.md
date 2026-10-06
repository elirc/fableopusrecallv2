# 02 — Auth gate and threat modeling

> **Status on `main` (checked 2026-10-06).** This entry's threat model worked: R1 fixed three of its five breaks.
>
> - **Break 1 (matcher prefix) is fixed** in `2bac680`. The matcher is now `"/((?!login(?:/|$)|_next/|favicon[.]ico$|icons/|manifest[.]webmanifest$).*)"` (`src/middleware.ts:31`). It's exported as `MIDDLEWARE_MATCHER` from `src/lib/auth.ts:13`, and `tests/auth.test.ts:89-132` compiles it with Next's own matcher compiler and asserts that `/loginx`, `/login-review`, `/tracks/http.2` and `/stats.json` are gated while `/login`, `/login/`, `/favicon.ico` and `/manifest.webmanifest` are not. Dotted paths are no longer excluded, so `/api/export.csv` would be gated.
> - **Break 3 (control-character open redirect) is fixed** in `0189baa`. `safeNextPath` (`auth.ts:60-70`) rejects `[\x00-\x1f\x7f\\]`, resolves with `new URL(next, "http://x")` and requires the origin to stay `http://x`. `tests/auth.test.ts:44-54` sweeps every ASCII character.
> - **"Page loaders have no second check" is fixed.** `requireSession()` (`auth.ts:95-99`) runs in `src/app/(app)/layout.tsx:48`.
> - **Still open:** login compares the raw secret, so loop time depends on its length (`src/lib/actions/auth.ts:14`); the 500 ms sleep is still the only throttle (`:15`); `secure` still depends on `NODE_ENV` (`:22`); tokens still never expire server-side; and rotating the secret mid-session now surfaces as a Retry banner that can never succeed (`ReviewSession.tsx:172`), still with no redirect to `/login`.
>
> The quotes below show the code at `7c71283`, where `safeNextPath` was a prefix check and the matcher was `"/((?!login|_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"`.

## Context in this repo

The whole security model is one shared secret and one cookie. The token is an HMAC of a **constant** message:

```ts
// src/lib/auth.ts:14-21
export async function sessionToken(secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(SESSION_MESSAGE));
  return toHex(sig);
}
```

So every valid cookie ever issued is the same string until `RECALL_SECRET` changes. The middleware recomputes it (with a per-isolate cache keyed on the secret) and compares:

```ts
// src/middleware.ts:9-19
if (!secret) {
  return new NextResponse("Server misconfigured: RECALL_SECRET is not set.", { status: 500 });
}
if (!cached || cached.secret !== secret) {
  cached = { secret, token: await sessionToken(secret) };
}
const presented = req.cookies.get(SESSION_COOKIE)?.value ?? "";
if (presented && safeEqual(presented, cached.token)) {
  return NextResponse.next();
}
```

Other pieces:

- `src/lib/actions/auth.ts:9-28`: `login` compares the **raw** submitted secret with `safeEqual(provided, secret)`, sleeps 500 ms on failure, then sets the cookie with `httpOnly`, `sameSite: "lax"`, `secure` only when `NODE_ENV === "production"`, and a 30-day `maxAge`.
- `src/lib/actions/guard.ts:5-12`: `assertAuthenticated()`, which every mutating action calls first ("Defence in depth; the middleware is the primary gate").
- `src/lib/auth.ts:34-37`: `safeNextPath`, which rejects `//` and `/\` redirect targets.
- The matcher: `src/middleware.ts:31` `"/((?!login|_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"`.

## The junior view vs the senior view

**Junior:** "Middleware checks the cookie, so the app is protected." The job looks done once the happy path redirects to `/login`.

**Senior:** writes the **security claim** first, then attacks it. Recall's claim: *"Only someone who knows `RECALL_SECRET`, or holds a cookie issued since the last rotation, can read or change data."* Then:

- **What does the matcher *not* cover?** The negative lookahead `(?!login...)` has no trailing `/` or `$`, so it excludes every path that *starts with* `login`. I tested the same regex: `/login-history` and `/loginx` don't match, so the middleware doesn't run for them. Any path whose last segment contains a dot (`/tracks/v1.2`, `/api/export.csv`) is also excluded. Today no such routes exist. The first person to add `/api/export.csv` ships an unauthenticated endpoint.
- **Server actions are public POST endpoints.** A POST to `/login` carrying a `Next-Action` header never passes through the middleware, because `/login` is excluded. Whether a given action ID resolves on that route depends on Next internals. `assertAuthenticated` exists precisely so that doesn't matter. Page loaders (`loadSession`, `loadDashboard`) have **no** second check and rely entirely on the matcher.
- **Rate limiting.** The 500 ms `sleep` delays each failed response, but it doesn't limit anything: serverless instances run requests in parallel, so an attacker sending 100 concurrent guesses pays 500 ms once, not 100 times. The real defence is secret entropy.
- **Timing.** `safeEqual` runs `max(a.length, b.length)` iterations. On the cookie path both sides are 64 hex chars, so that's fine. On the login path the loop time depends on the length of the *secret*, which in principle leaks it. The standard fix is to compare `HMAC(k, provided)` with `HMAC(k, secret)`, which makes both sides fixed-length.
- **Blast radius of theft:** a stolen cookie gives 30 days of full access and can only be revoked by rotating the secret, which logs out every device.

## Decisions made here and why

From `docs/PLAN-M1.md` §3 and CHALLENGE 2 (`:87`):

- **HMAC of a constant instead of a sessions table.** The benefit is that the middleware needs no DB call on the edge: auth doesn't depend on Neon's availability, and there's no per-request DB latency. The cost is no per-device revocation and no expiry you control on the server side (`maxAge` is a client hint, and the token itself never expires).
- **Rejected: a random session id stored in the DB.** It would give revocation and an audit trail, at the cost of a DB read per request at the edge (the neon-http driver works on the edge, but then every page view depends on the DB).
- **Rejected: a signed expiring token (JWT or HMAC over `issuedAt`).** This is the middle ground the plan didn't take: `HMAC(secret, "v1:" + issuedAt)` gives server-enforced expiry with no DB. It's worth doing (exercise 2).
- **Fail closed:** a missing secret returns 500 rather than opening the app (`middleware.ts:8-11`, failure mode (d) in the plan).
- **Web Crypto everywhere**, so one `sessionToken` works on both edge and Node (failure mode (e)).

## How I'd break it

1. **Add a page at `src/app/(app)/login-history/page.tsx`.** It renders without a cookie, because the matcher's `(?!login` excludes it. Detect it with a test that runs the matcher regex against every route in `.next/server/app-paths-manifest.json` (exercise 3).
2. **Deploy with `NODE_ENV` not set to `production`** (for example, a preview environment configured oddly). The cookie is issued without `Secure` and can go out over plain HTTP on any `http://` link to the domain. Detect it by checking `Set-Cookie` in the login response in DevTools.
3. **Open redirect through control characters.** `safeNextPath("/\t/evil.example")` returns the input unchanged: it starts with `/`, and the second character is a tab, not `/` or `\`. Browsers strip tabs from URLs, so if Next writes that into `Location` unencoded, the result is `//evil.example`. Probe it: `POST /login` with `next=%2F%09%2Fevil.example` and a correct secret, then check the `Location` header. Either way, the fix is to parse with `new URL(next, "http://x")` and require `origin === "http://x"`.
4. **Parallel brute force.** 1,000 concurrent `login` POSTs finish in about 500 ms of wall time. With a short secret like `hunter22` it falls. Detect it: there's no log line for failed logins at all (entry 11).
5. **Secret rotation mid-session.** Rotate `RECALL_SECRET` in Vercel while a review is open. The next `gradeCard` throws `Not authenticated` in `guard.ts:10`, and the client shows "Saving that grade failed" with no redirect to login. The user keeps grading into the void until the session ends.

## Exercises

1. ⭐ **Test the gate's pure parts.** *Done on main* (`tests/auth.test.ts`); do it from `7c71283` and compare. Add `tests/auth.test.ts`: `safeEqual` (equal, different, different lengths, empty), `safeNextPath` (`/review`, `//x`, `/\\x`, `https://x`, `/\t/x`, `null`), and `sessionToken` determinism. *Accept:* the `/\t/x` case is either rejected by a fixed `safeNextPath` or explicitly documented as accepted, with the reason.
2. ⭐⭐ **Server-enforced expiry without a DB.** Change the token to `v2.<issuedAtEpoch>.<HMAC(secret, "recall-session-v2:" + issuedAt)>` and reject tokens older than `SESSION_MAX_AGE_SECONDS` in both the middleware and `guard.ts`. *Accept:* unit tests cover valid, expired, tampered-timestamp and old-v1 tokens. v1 cookies are rejected, and the commit message explains that this is a forced logout.
3. ⭐⭐ **Matcher regression test.** *Done on main* (`MIDDLEWARE_MATCHER` plus `tests/auth.test.ts:89-132`). Note how the real test feeds the pattern through Next's `getMiddlewareMatchers` instead of `new RegExp`, and why `[.]` replaced `\\.` (`auth.ts:6-12`). Extract the matcher pattern into a constant, and write a test asserting that `/`, `/review`, `/settings` and `/login-history` behave as intended. The last one should be gated, so fix the regex, for example `login(?:/|$)`. *Accept:* the test fails on the current regex and passes after the fix.
4. ⭐⭐⭐ **Sessions table.** Add `sessions(id uuid pk, created_at, last_seen_at, revoked_at, user_agent)`, issue the random id as the cookie, check it in `guard.ts` (Node), and keep the middleware as a cheap "cookie present and well-formed" check. Add a "log out other devices" button to Settings. *Accept:* your journal compares revocation latency, per-request cost and failure behaviour when Neon is down, for this design vs CHALLENGE 2.
5. ⭐ **Prove the fixes without installing anything.** *Goal:* see breaks 1 and 3 reproduce on the old code and fail on the new code, using only Node. In Git Bash, from the repo root, run `mkdir -p scratch && git show 7c71283:src/lib/auth.ts > scratch/auth-old.ts`, then write `scratch/auth.test.mjs`:

   ```js
   import { test } from "node:test";
   import assert from "node:assert/strict";
   import * as now from "../src/lib/auth.ts";
   import * as old from "./auth-old.ts";

   // Approximation of Next's compiled matcher: anchor the pattern as a plain RegExp.
   const gated = (pattern, path) => new RegExp(`^${pattern}$`).test(path);
   const OLD_MATCHER = "/((?!login|_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)";

   test("old matcher left /login-history and dotted paths public", () => {
     assert.equal(gated(OLD_MATCHER, "/login-history"), false);
     assert.equal(gated(OLD_MATCHER, "/api/export.csv"), false);
   });
   test("current matcher gates them, but not /login itself", () => {
     assert.equal(gated(now.MIDDLEWARE_MATCHER, "/login-history"), true);
     assert.equal(gated(now.MIDDLEWARE_MATCHER, "/api/export.csv"), true);
     assert.equal(gated(now.MIDDLEWARE_MATCHER, "/login"), false);
   });
   test("old safeNextPath let a tab through; current one rejects it", () => {
     assert.equal(old.safeNextPath("/\t/evil.example"), "/\t/evil.example");
     assert.equal(now.safeNextPath("/\t/evil.example"), "/");
   });
   ```

   **Check:** `node --experimental-strip-types --test scratch/auth.test.mjs` reports `# pass 3`. Then add a case of your own: a path you think the *current* matcher wrongly gates or wrongly leaves open, and explain in your journal why the plain-`RegExp` approximation can disagree with Next's compiler (hint: the `_next/data` and `.json` wrapping mentioned at `tests/auth.test.ts:4`). Delete `scratch/` when you're done.

## Interview angle

- **"Walk me through how your app authenticates."** Shared secret, then an HMAC of a constant in an httpOnly, SameSite=Lax cookie, checked at the edge with Web Crypto and again in each server action. It's stateless and needs no DB. The trade-off is that revocation means rotating the secret, which I accepted because there's one user and one secret.
- **"Is a sleep a rate limit?"** No. It delays each failed response but doesn't bound throughput, because serverless handlers run in parallel. A real limit needs shared state: a counter in Postgres or Redis keyed by IP or globally, with lockout or exponential backoff.
- **"Why check auth in server actions if middleware already does?"** Because actions are public POST endpoints, and the middleware's coverage is only as good as its matcher regex. In this repo's first version the matcher excluded anything starting with `login`, so the action guard was the real control for writes. The fix was to anchor the regex, pin it with a test, and add `requireSession()` to the page layout so page loaders have a second check too.
- **"How would you add revocation?"** Either store sessions server-side and check them per request, or put an issued-at time in the signed token and keep a server-side "not before" timestamp. The second keeps the edge stateless for the common case and makes "log out everywhere" a single-row update instead of a secret rotation.
- **"What's CSRF exposure here?"** Server actions are POSTs, and Next rejects action requests whose `Origin` doesn't match the host. On top of that, the cookie is SameSite=Lax. The residual risk is any GET with side effects, and there are none today. `logout` is an action, not a link.

## Further reading

- OWASP ASVS v4, V3 "Session Management". A checklist to hold the design against.
- RFC 6265bis, "Cookies: HTTP State Management Mechanism". What `SameSite`, `Secure` and `Max-Age` guarantee (and don't).
- Next.js docs, "Data Security" / "Server Actions: security". Actions as public endpoints, Origin checks, closures.
- Adam Shostack, *Threat Modeling: Designing for Security*. The STRIDE habit of stating the claim first.
