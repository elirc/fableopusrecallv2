import { describe, expect, it } from "vitest";
import { dedupeAgainst, findNearDuplicates, normalizePrompt, promptHash, tokenJaccard } from "@/lib/dedup";

describe("normalizePrompt / promptHash", () => {
  it("lowercases, strips punctuation and collapses whitespace", () => {
    expect(normalizePrompt("  What is   CORS?! ")).toBe("what is cors");
    expect(normalizePrompt("Cache-Control: no-store")).toBe("cache control no store");
  });

  it("hashes normalized prompts identically", () => {
    expect(promptHash("What is CORS?")).toBe(promptHash("what is cors"));
    expect(promptHash("What is CORS?")).not.toBe(promptHash("What is CSRF?"));
    expect(promptHash("x")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("tokenJaccard", () => {
  it("is 1 for identical, 0 for disjoint", () => {
    expect(tokenJaccard("a b c", "c b a")).toBe(1);
    expect(tokenJaccard("a b", "c d")).toBe(0);
    expect(tokenJaccard("", "")).toBe(1);
  });

  it("is proportional to overlap", () => {
    expect(tokenJaccard("a b c d", "a b c e")).toBeCloseTo(3 / 5);
  });
});

describe("findNearDuplicates", () => {
  it("finds pairs above threshold", () => {
    const items = [
      { id: "1", prompt: "What does the Vary header tell a cache?" },
      { id: "2", prompt: "What does the Vary header tell a cache" },
      { id: "3", prompt: "Which methods are idempotent?" },
    ];
    const pairs = findNearDuplicates(items);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ a: "1", b: "2" });
  });
});

describe("dedupeAgainst", () => {
  const existing = [{ id: "db-1", prompt: "What three parts make up a web origin?" }];

  it("drops exact and near duplicates of existing prompts", () => {
    const candidates = [
      { id: "c1", prompt: "What three parts make up a web origin" },
      { id: "c2", prompt: "What three parts make up a web origin, exactly?" },
      { id: "c3", prompt: "Who enforces CORS?" },
    ];
    const { kept, dropped } = dedupeAgainst(candidates, existing);
    expect(kept.map((k) => k.id)).toEqual(["c3"]);
    expect(dropped.map((d) => d.item.id)).toEqual(["c1", "c2"]);
    expect(dropped[0].reason).toContain("exact");
    expect(dropped[1].reason).toContain("near");
    expect(dropped[0].against).toBe("db-1");
  });

  it("keeps the earlier candidate on cross-set collisions", () => {
    const candidates = [
      { id: "opus-1", prompt: "What is a preflight request?" },
      { id: "gemini-1", prompt: "What is a preflight request" },
    ];
    const { kept, dropped } = dedupeAgainst(candidates, []);
    expect(kept.map((k) => k.id)).toEqual(["opus-1"]);
    expect(dropped[0].against).toBe("opus-1");
  });

  it("respects the threshold", () => {
    const candidates = [
      { id: "a", prompt: "one two three four five" },
      { id: "b", prompt: "one two three four six" },
    ];
    expect(dedupeAgainst(candidates, [], 0.9).kept).toHaveLength(2);
    expect(dedupeAgainst(candidates, [], 0.6).kept).toHaveLength(1);
  });
});
