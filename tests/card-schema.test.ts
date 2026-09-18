import { describe, expect, it } from "vitest";
import { cardSchema, seedFileSchema, toCardRow } from "@/lib/cards/schema";

const basic = {
  type: "basic",
  prompt: "What is CORS?",
  answer: "Cross-Origin Resource Sharing",
  explanation: "A browser mechanism.",
  tags: ["cors"],
  difficulty: 1,
};

const mcq = {
  type: "mcq",
  prompt: "Which status means Created?",
  choices: ["200", "201", "204", "301"],
  answerIndex: 1,
  explanation: "201 Created.",
  tags: ["http"],
  difficulty: 2,
};

const cloze = {
  type: "cloze",
  prompt: "Fill in the blank.",
  code: "const add = (a) => (b) => ____;",
  language: "js",
  answer: "a + b",
  explanation: "Curried add.",
  tags: [],
  difficulty: 2,
};

describe("cardSchema", () => {
  it("accepts valid basic / mcq / cloze cards", () => {
    expect(cardSchema.safeParse(basic).success).toBe(true);
    expect(cardSchema.safeParse(mcq).success).toBe(true);
    expect(cardSchema.safeParse(cloze).success).toBe(true);
  });

  it("defaults generatorModel to human-seed", () => {
    const parsed = cardSchema.parse(basic);
    expect(parsed.generatorModel).toBe("human-seed");
  });

  it("mcq needs exactly 4 distinct choices and a valid index", () => {
    expect(cardSchema.safeParse({ ...mcq, choices: ["a", "b", "c"] }).success).toBe(false);
    expect(cardSchema.safeParse({ ...mcq, choices: ["a", "b", "c", "d", "e"] }).success).toBe(false);
    expect(cardSchema.safeParse({ ...mcq, choices: ["a", "b", "c", " a "] }).success).toBe(false);
    expect(cardSchema.safeParse({ ...mcq, answerIndex: 4 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...mcq, answerIndex: -1 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...mcq, answerIndex: 1.5 }).success).toBe(false);
  });

  it("cloze needs the blank marker and matching answer count", () => {
    expect(cardSchema.safeParse({ ...cloze, code: "const x = 1;" }).success).toBe(false);
    expect(cardSchema.safeParse({ ...cloze, code: "____ ____", answer: "a" }).success).toBe(false);
    expect(cardSchema.safeParse({ ...cloze, code: "____ ____", answer: "a | b" }).success).toBe(true);
    expect(cardSchema.safeParse({ ...cloze, language: "python" }).success).toBe(false);
  });

  it("enforces difficulty bounds", () => {
    expect(cardSchema.safeParse({ ...basic, difficulty: 0 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...basic, difficulty: 4 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...basic, difficulty: 2.5 }).success).toBe(false);
  });

  it("rejects empty prompt / answer / explanation", () => {
    expect(cardSchema.safeParse({ ...basic, prompt: "   " }).success).toBe(false);
    expect(cardSchema.safeParse({ ...basic, answer: "" }).success).toBe(false);
    expect(cardSchema.safeParse({ ...basic, explanation: " " }).success).toBe(false);
  });

  it("trims, lowercases, dedupes and caps tags", () => {
    const parsed = cardSchema.parse({ ...basic, tags: [" HTTP ", "http", "Cors", ""] });
    expect(parsed.tags).toEqual(["http", "cors"]);
    const tooMany = { ...basic, tags: Array.from({ length: 9 }, (_, i) => `t${i}`) };
    expect(cardSchema.safeParse(tooMany).success).toBe(false);
  });

  it("validates optional provenance fields", () => {
    expect(cardSchema.safeParse({ ...basic, reviewScore: 6 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...basic, reviewScore: 4, reviewerModel: "x" }).success).toBe(true);
  });
});

describe("toCardRow", () => {
  it("derives mcq answer from choices and builds payload per type", () => {
    const row = toCardRow(cardSchema.parse(mcq), 7);
    expect(row.answer).toBe("201");
    expect(row.payload).toEqual({ choices: ["200", "201", "204", "301"], answerIndex: 1 });
    expect(row.lessonId).toBe(7);
    expect(row.promptHash).toMatch(/^[0-9a-f]{64}$/);

    const clozeRow = toCardRow(cardSchema.parse(cloze), 7);
    expect(clozeRow.payload).toEqual({ code: cloze.code, language: "js" });
    // Generic cloze prompts must not collide when the code differs.
    const otherCloze = toCardRow(cardSchema.parse({ ...cloze, code: "let ____ = 1;" }), 7);
    expect(otherCloze.promptHash).not.toBe(clozeRow.promptHash);
    expect(toCardRow(cardSchema.parse(basic), 7).payload).toEqual({});
  });
});

describe("seedFileSchema", () => {
  it("validates a whole seed file", () => {
    const file = {
      track: { slug: "t", title: "T", description: "d", sortOrder: 1 },
      module: { slug: "m", title: "M", sortOrder: 1 },
      lesson: { slug: "l", title: "L", sortOrder: 1 },
      cards: [basic, mcq, cloze],
    };
    expect(seedFileSchema.safeParse(file).success).toBe(true);
    expect(seedFileSchema.safeParse({ ...file, cards: [] }).success).toBe(false);
    expect(seedFileSchema.safeParse({ ...file, lesson: { slug: "", title: "L" } }).success).toBe(false);
  });
});
