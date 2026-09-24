export const SESSION_COOKIE = "recall_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const SESSION_MESSAGE = "recall-session-v1";

/**
 * Paths the middleware gates: everything except the login route (exactly `/login` or
 * `/login/...`), Next internals, the favicon, `/icons/` and the web manifest.
 * `src/middleware.ts` must repeat this as a literal (Next analyses `config.matcher`
 * statically); `tests/auth.test.ts` checks the two stay identical. `[.]` is used instead
 * of `\\.` because path-to-regexp drops a single backslash escape, turning it into "any char".
 */
export const MIDDLEWARE_MATCHER = "/((?!login(?:/|$)|_next/|favicon[.]ico$|icons/|manifest[.]webmanifest$).*)";

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * HMAC-SHA256(secret, "recall-session-v1") as hex. Uses Web Crypto so the same code runs
 * in the edge middleware and in Node server actions.
 */
export async function sessionToken(secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(SESSION_MESSAGE));
  return toHex(sig);
}

/** Constant-time string comparison (no early exit on the first differing character). */
export function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** True when `presented` is the session token for `secret`. False when either is missing. */
export async function isValidSession(
  presented: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!presented || !secret) return false;
  return safeEqual(presented, await sessionToken(secret));
}

// C0 controls, DEL and backslash: the URL parser strips or rewrites these, which is how
// "/\t/evil.com" used to become "//evil.com" after a prefix check passed (review O1).
const UNSAFE_CHARS = /[\x00-\x1f\x7f\\]/;
const PROBE_ORIGIN = "http://x";

/**
 * Only allow same-origin relative paths as post-login redirect targets. Validates by
 * resolving the way the browser will, not by string prefix. Returns pathname + search.
 */
export function safeNextPath(next: string | null | undefined): string {
  if (typeof next !== "string" || !next.startsWith("/") || UNSAFE_CHARS.test(next)) return "/";
  let url: URL;
  try {
    url = new URL(next, PROBE_ORIGIN);
  } catch {
    return "/";
  }
  if (url.origin !== PROBE_ORIGIN) return "/";
  return url.pathname + url.search;
}

/**
 * The `next` value the middleware puts on its /login redirect, or null to omit it.
 * Omitted for "/", for RSC requests (header `RSC` or `_rsc` param: the post-login
 * redirect would land on a flight payload) and for anything `safeNextPath` rejects.
 * The pathname is decoded so `/%72eview` round-trips to `/review` (review F16).
 */
export function loginRedirectNext(url: URL, isRscRequest: boolean): string | null {
  if (isRscRequest || url.searchParams.has("_rsc")) return null;
  let pathname = url.pathname;
  try {
    pathname = decodeURI(pathname);
  } catch {
    // Malformed escape sequence: keep the encoded form.
  }
  const safe = safeNextPath(pathname + url.search);
  return safe === "/" ? null : safe;
}

/**
 * Defence in depth for server-rendered pages: redirect to /login unless the request
 * carries a valid session cookie. The middleware is the primary gate. `next/*` is
 * imported lazily so the edge middleware, which imports this module, does not pull it in.
 */
export async function requireSession(): Promise<void> {
  const [{ cookies }, { redirect }] = await Promise.all([import("next/headers"), import("next/navigation")]);
  const presented = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await isValidSession(presented, process.env.RECALL_SECRET))) redirect("/login");
}
