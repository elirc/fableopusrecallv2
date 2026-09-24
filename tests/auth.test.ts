import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
// Next's own compiler for `config.matcher` (path-to-regexp + the _next/data and .json wrapping).
import * as staticInfo from "next/dist/build/analysis/get-page-static-info";
import { MIDDLEWARE_MATCHER, isValidSession, loginRedirectNext, safeEqual, safeNextPath, sessionToken } from "@/lib/auth";

const ORIGIN = "https://recall.example";
const resolvesSameOrigin = (path: string) => new URL(path, ORIGIN).origin === ORIGIN;

describe("safeNextPath", () => {
  it.each([
    ["/review", "/review"],
    ["/review?x=1", "/review?x=1"],
    ["/tracks/abc?y=2&z=3", "/tracks/abc?y=2&z=3"],
    // Encoded slashes stay encoded, so the path is same-origin.
    ["/%2F%2Fevil.com", "/%2F%2Fevil.com"],
  ])("keeps same-origin path %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
    expect(resolvesSameOrigin(safeNextPath(input))).toBe(true);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "/\t/evil.com", // what searchParams yields for /%09/evil.com (O1)
    decodeURIComponent("/%09/evil.com"),
    "/\n/evil.com",
    "/\r/evil.com",
    "/\x00/evil.com",
    "/\x7f/evil.com",
    "https://evil.com",
    "http:/evil.com",
    "javascript:alert(1)",
    "evil.com",
    "",
    null,
    undefined,
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("never yields a cross-origin target for any single injected ASCII character", () => {
    for (let c = 0; c < 128; c++) {
      const ch = String.fromCharCode(c);
      for (const candidate of [`/${ch}/evil.com`, `${ch}//evil.com`, `/${ch}evil.com`, `//${ch}evil.com`]) {
        const out = safeNextPath(candidate);
        expect(out.startsWith("/")).toBe(true);
        expect(resolvesSameOrigin(out)).toBe(true);
        expect(out.startsWith("//")).toBe(false);
      }
    }
  });
});

describe("safeEqual", () => {
  it("compares strings", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "ab")).toBe(false);
    expect(safeEqual("ab", "abc")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
    expect(safeEqual("", "a")).toBe(false);
  });
});

describe("sessionToken", () => {
  it("is HMAC-SHA256(secret, 'recall-session-v1') in hex", async () => {
    const expected = createHmac("sha256", "s3cret").update("recall-session-v1").digest("hex");
    const token = await sessionToken("s3cret");
    expect(token).toBe(expected);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(await sessionToken("s3cret")).toBe(token);
    expect(await sessionToken("other")).not.toBe(token);
  });

  it("isValidSession accepts only the matching token", async () => {
    const token = await sessionToken("s3cret");
    expect(await isValidSession(token, "s3cret")).toBe(true);
    expect(await isValidSession(token, "other")).toBe(false);
    expect(await isValidSession("", "s3cret")).toBe(false);
    expect(await isValidSession(undefined, "s3cret")).toBe(false);
    expect(await isValidSession(token, undefined)).toBe(false);
    expect(await isValidSession(token, "")).toBe(false);
  });
});

describe("middleware matcher", () => {
  // Runtime export that the package typings do not declare.
  const { getMiddlewareMatchers } = staticInfo as unknown as {
    getMiddlewareMatchers: (matcher: string, nextConfig: object) => { regexp: string }[];
  };
  const [compiled] = getMiddlewareMatchers(MIDDLEWARE_MATCHER, {});
  const re = new RegExp(compiled.regexp);

  it("is the literal used in src/middleware.ts (Next needs a static literal there)", () => {
    const source = readFileSync(new URL("../src/middleware.ts", import.meta.url), "utf8");
    expect(source).toContain(JSON.stringify(MIDDLEWARE_MATCHER));
  });

  it.each([
    "/",
    "/review",
    "/review/",
    "/Review",
    "/%72eview",
    "/review.",
    "/review.json",
    "/review.rsc",
    "/review.txt",
    "/index.rsc",
    "/stats.json",
    "/tracks/http.2",
    "/loginx",
    "/login-review",
    "/login.json",
    "/faviconXico",
    "/favicon.icox",
    "/manifestXwebmanifest",
    "/_next/data/build/review.json",
  ])("requires auth for %s", (path) => {
    expect(re.test(path)).toBe(true);
  });

  it.each(["/login", "/login/", "/login/review", "/_next/static/chunks/a.js", "/_next/image", "/favicon.ico", "/icons/icon-192.png", "/manifest.webmanifest"])(
    "does not gate %s",
    (path) => {
      expect(re.test(path)).toBe(false);
    },
  );
});

describe("loginRedirectNext", () => {
  const url = (s: string) => new URL(s, ORIGIN);

  it("carries the decoded path and query", () => {
    expect(loginRedirectNext(url("/review?x=1"), false)).toBe("/review?x=1");
    expect(loginRedirectNext(url("/%72eview"), false)).toBe("/review");
  });

  it("omits next for the root, RSC requests and _rsc prefetches", () => {
    expect(loginRedirectNext(url("/"), false)).toBeNull();
    expect(loginRedirectNext(url("/review"), true)).toBeNull();
    expect(loginRedirectNext(url("/review?_rsc=abc"), false)).toBeNull();
  });

  it("never produces an unsafe target", () => {
    expect(loginRedirectNext(url("/%09/evil.com"), false)).toBeNull();
    expect(loginRedirectNext(url("/%E0%A4%A"), false)).toBe("/%E0%A4%A");
  });
});
