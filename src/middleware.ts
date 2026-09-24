import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, loginRedirectNext, safeEqual, sessionToken } from "@/lib/auth";

let cached: { secret: string; token: string } | null = null;

export async function middleware(req: NextRequest) {
  const secret = process.env.RECALL_SECRET;
  // Fail closed: a missing secret must never open the app.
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

  const next = loginRedirectNext(req.nextUrl, req.headers.has("rsc"));
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  if (next) url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  // Must stay identical to MIDDLEWARE_MATCHER in src/lib/auth.ts (tests/auth.test.ts enforces it).
  matcher: ["/((?!login(?:/|$)|_next/|favicon[.]ico$|icons/|manifest[.]webmanifest$).*)"],
};
