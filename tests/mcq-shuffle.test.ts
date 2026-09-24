import { describe, expect, it } from "vitest";
import { mcqSeed, mulberry32, shuffleChoices } from "@/lib/mcq-shuffle";

const choices = ["alpha", "beta", "gamma", "delta"];

describe("shuffleChoices", () => {
  it("returns a permutation and maps answerIndex to the same choice", () => {
    for (let seed = 0; seed < 500; seed++) {
      for (let answer = 0; answer < choices.length; answer++) {
        const out = shuffleChoices(choices, answer, seed);
        expect([...out.choices].sort()).toEqual([...choices].sort());
        expect(out.choices[out.answerIndex]).toBe(choices[answer]);
      }
    }
  });

  it("is deterministic for a seed and does not mutate the input", () => {
    const input = [...choices];
    const a = shuffleChoices(input, 2, 123_456);
    const b = shuffleChoices(input, 2, 123_456);
    expect(a).toEqual(b);
    expect(input).toEqual(choices);
  });

  it("changes order across reviews of the same card (seed = id * 1000 + reps)", () => {
    const orders = new Set(Array.from({ length: 20 }, (_, reps) => shuffleChoices(choices, 0, mcqSeed(42, reps)).choices.join()));
    expect(orders.size).toBeGreaterThan(5);
  });

  it("spreads the answer roughly uniformly over positions", () => {
    const counts = [0, 0, 0, 0];
    const n = 4000;
    for (let id = 1; id <= n; id++) counts[shuffleChoices(choices, 1, mcqSeed(id, 0)).answerIndex]++;
    for (const c of counts) expect(c / n).toBeGreaterThan(0.2);
  });

  it("keeps -1 for a missing or out-of-range answer key", () => {
    expect(shuffleChoices(choices, -1, 7).answerIndex).toBe(-1);
    expect(shuffleChoices(choices, 9, 7).answerIndex).toBe(-1);
  });

  it("handles empty and single-choice lists", () => {
    expect(shuffleChoices([], -1, 1)).toEqual({ choices: [], answerIndex: -1 });
    expect(shuffleChoices(["only"], 0, 1)).toEqual({ choices: ["only"], answerIndex: 0 });
  });
});

describe("mulberry32", () => {
  it("is deterministic and stays in [0, 1)", () => {
    const a = mulberry32(99);
    const b = mulberry32(99);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});
