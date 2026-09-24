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

describe("dedupeAgainst across sets (DB vs generated, model precedence)", () => {
  const db = [
    { id: "db-1", prompt: "What does HTTP 410 Gone signal to clients?" },
    { id: "seed-1", prompt: "Which status code should a successful POST that creates a resource return?" },
  ];

  it("drops generated cards that collide with DB or seed prompts from any model", () => {
    const candidates = [
      { id: "opus-0", prompt: "What does HTTP 410 Gone signal to clients" },
      { id: "gemini-0", prompt: "Which status code should a successful POST that creates a resource return" },
      { id: "gemini-1", prompt: "When is 422 preferable to 400?" },
    ];
    const { kept, dropped } = dedupeAgainst(candidates, db);
    expect(kept.map((k) => k.id)).toEqual(["gemini-1"]);
    expect(dropped.map((d) => [d.item.id, d.against])).toEqual([
      ["opus-0", "db-1"],
      ["gemini-0", "seed-1"],
    ]);
  });

  it("existing prompts win over every model; among models the earlier one wins", () => {
    const opus = [
      { id: "opus-0", prompt: "Why is 401 named Unauthorized when it means unauthenticated?" },
      { id: "opus-1", prompt: "What header must accompany a 405 response?" },
    ];
    const gemini = [
      { id: "gemini-0", prompt: "What header must accompany a 405 response" },
      { id: "gemini-1", prompt: "What does HTTP 410 Gone signal to clients?" },
      { id: "gemini-2", prompt: "Why is 401 named Unauthorized when it really means unauthenticated?" },
    ];
    const opusFirst = dedupeAgainst([...opus, ...gemini], db);
    expect(opusFirst.kept.map((k) => k.id)).toEqual(["opus-0", "opus-1"]);
    expect(Object.fromEntries(opusFirst.dropped.map((d) => [d.item.id, d.against]))).toEqual({
      "gemini-0": "opus-1",
      "gemini-1": "db-1",
      "gemini-2": "opus-0",
    });

    // Reversing --models order flips which model's copy survives.
    const geminiFirst = dedupeAgainst([...gemini, ...opus], db);
    expect(geminiFirst.kept.map((k) => k.id)).toEqual(["gemini-0", "gemini-2"]);
  });
});
