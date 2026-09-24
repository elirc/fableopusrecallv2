import { describe, expect, it } from "vitest";
import { levelForXp, levelProgress, xpForLevel, xpForReview } from "@/lib/xp";

describe("xpForReview", () => {
  it("scales with grade", () => {
    expect(xpForReview(1, 1)).toBe(3);
    expect(xpForReview(2, 1)).toBe(8);
    expect(xpForReview(3, 1)).toBe(10);
    expect(xpForReview(4, 1)).toBe(13);
  });

  it("scales with difficulty", () => {
    expect(xpForReview(3, 1)).toBe(10);
    expect(xpForReview(3, 2)).toBe(13);
    expect(xpForReview(3, 3)).toBe(15);
    expect(xpForReview(4, 3)).toBe(19);
  });

  it("falls back to multiplier 1 for an out-of-range difficulty", () => {
    for (const d of [0, 4, -1, 1.5, Number.NaN]) expect(xpForReview(3, d)).toBe(10);
    expect(xpForReview(1, 0)).toBe(3);
    expect(xpForReview(4, 4)).toBe(13);
  });

  it("always returns an integer", () => {
    for (const r of [1, 2, 3, 4] as const) {
      for (const d of [1, 2, 3]) expect(Number.isInteger(xpForReview(r, d))).toBe(true);
    }
  });
});

describe("levels", () => {
  it("level is monotonic in xp", () => {
    let prev = 0;
    for (let xp = 0; xp <= 5000; xp += 7) {
      const level = levelForXp(xp);
      expect(level).toBeGreaterThanOrEqual(prev);
      prev = level;
    }
  });

  it("has the expected boundaries", () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(99)).toBe(1);
    expect(levelForXp(100)).toBe(2);
    expect(levelForXp(399)).toBe(2);
    expect(levelForXp(400)).toBe(3);
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(100);
    expect(xpForLevel(3)).toBe(400);
    for (let level = 1; level < 20; level++) expect(levelForXp(xpForLevel(level))).toBe(level);
  });

  it("reports progress within the level", () => {
    expect(levelProgress(0)).toEqual({ level: 1, into: 0, needed: 100 });
    expect(levelProgress(150)).toEqual({ level: 2, into: 50, needed: 300 });
  });
});
