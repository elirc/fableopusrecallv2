import { describe, expect, it } from "vitest";
import { reviewBatchSchema, type GeneratedCard, type ReviewVerdict } from "@/lib/llm/schemas";
import { applyVerdict, effectiveScore, minRuleScore } from "@/lib/llm/verdict";

const basic: GeneratedCard = {
  type: "basic",
  prompt: "What is 404?",
  answer: "Not Found",
  explanation: "Because.",
  tags: ["http"],
  difficulty: 1,
};
const mcq: GeneratedCard = {
  type: "mcq",
  prompt: "Which code means Gone?",
  choices: ["404", "410", "409", "422"],
  answerIndex: 1,
  explanation: "410 is permanent.",
  tags: ["http"],
  difficulty: 2,
};

const verdict = (v: Partial<ReviewVerdict>): ReviewVerdict => ({
  index: 0,
  correctness: 5,
  clarity: 5,
  distractors: null,
  overall: 5,
  notes: "",
  ...v,
});

describe("score rules", () => {
  it("min rule treats null distractors as 5", () => {
    expect(minRuleScore({ correctness: 4, clarity: 5, distractors: null })).toBe(4);
    expect(minRuleScore({ correctness: 5, clarity: 5, distractors: 2 })).toBe(2);
  });

  it("uses the lower of the reviewer's overall and the min rule", () => {
    expect(effectiveScore(verdict({ clarity: 2, overall: 4 }))).toBe(2); // min rule is lower
    expect(effectiveScore(verdict({ overall: 3 }))).toBe(3); // reviewer is lower
    expect(effectiveScore(verdict({ distractors: 3, overall: 5 }))).toBe(3);
  });
});

describe("applyVerdict", () => {
  it("maps scores to status: >=4 active, 3 active + needs-polish, <=2 rejected", () => {
    expect(applyVerdict(basic, verdict({}))).toMatchObject({ score: 5, status: "active", statusTags: [] });
    expect(applyVerdict(basic, verdict({ overall: 4 }))).toMatchObject({ score: 4, status: "active", statusTags: [] });
    expect(applyVerdict(basic, verdict({ clarity: 3 }))).toMatchObject({
      score: 3,
      status: "active",
      statusTags: ["needs-polish"],
    });
    expect(applyVerdict(mcq, verdict({ distractors: 2 }))).toMatchObject({ score: 2, status: "rejected" });
    expect(applyVerdict(basic, verdict({ correctness: 1, overall: 1 }))).toMatchObject({ score: 1, status: "rejected" });
  });

  it("applies a valid rewrite", () => {
    const rewritten = { ...basic, prompt: "What does HTTP 404 mean?" };
    const out = applyVerdict(basic, verdict({ overall: 4, rewritten }));
    expect(out.rewriteApplied).toBe(true);
    expect(out.card.prompt).toBe("What does HTTP 404 mean?");
    expect(out.score).toBe(4);
  });

  it("falls back to the original card and score when the rewrite is invalid", () => {
    const badCloze: GeneratedCard = {
      type: "cloze",
      prompt: "Fill the blanks",
      code: "res.status(____).send(____)",
      language: "js",
      answer: "404",
      explanation: "x",
      tags: [],
      difficulty: 2,
    };
    const out = applyVerdict(basic, verdict({ overall: 4, rewritten: badCloze }));
    expect(out.rewriteApplied).toBe(false);
    expect(out.card).toBe(basic);
    expect(out.score).toBe(4);
    expect(out.status).toBe("active");
    expect(out.rewriteError).toMatch(/blank/);
  });

  it("structurally invalid rewrites fail the batch schema (so the batch is retried)", () => {
    const parsed = reviewBatchSchema.safeParse({
      verdicts: [verdict({ rewritten: { ...mcq, choices: ["a", "a", "b", "c"] } })],
    });
    expect(parsed.success).toBe(false);
  });
});
