import { describe, expect, it } from "vitest";
import {
  CARD_RULES,
  GENERATION_SYSTEM,
  allocate,
  buildGenerationPrompt,
  buildReviewPrompt,
  difficultyCounts,
  typeCounts,
  withValidationFeedback,
} from "@/lib/llm/prompts";
import type { GeneratedCard, GenerationSpec } from "@/lib/llm/schemas";

const spec: GenerationSpec = {
  track: { slug: "web-http-apis", title: "Web, HTTP & APIs", description: "HTTP things", sortOrder: 1 },
  lessons: [
    {
      module: { slug: "http-fundamentals", title: "HTTP fundamentals", sortOrder: 1 },
      lesson: { slug: "status-codes", title: "Status codes", sortOrder: 2 },
      target: 15,
      typeMix: { basic: 0.5, mcq: 0.3, cloze: 0.2 },
      difficultyMix: { "1": 0.4, "2": 0.4, "3": 0.2 },
      focus: "401 vs 403, 404 vs 410",
    },
    {
      module: { slug: "http-fundamentals", title: "HTTP fundamentals", sortOrder: 1 },
      lesson: { slug: "headers-and-caching", title: "Headers & caching", sortOrder: 3 },
      target: 12,
      typeMix: { basic: 0.5, mcq: 0.3, cloze: 0.2 },
      difficultyMix: { "1": 0.4, "2": 0.4, "3": 0.2 },
      focus: "Cache-Control and ETag",
    },
  ],
};
const lesson = spec.lessons[0];

describe("allocate", () => {
  it("always sums to the target", () => {
    for (let target = 1; target <= 40; target++) {
      const t = typeCounts(target, lesson.typeMix);
      const d = difficultyCounts(target, lesson.difficultyMix);
      expect(t.basic + t.mcq + t.cloze).toBe(target);
      expect(d["1"] + d["2"] + d["3"]).toBe(target);
    }
  });

  it("uses largest remainders, ties to the first key", () => {
    expect(typeCounts(15, lesson.typeMix)).toEqual({ basic: 8, mcq: 4, cloze: 3 });
    expect(difficultyCounts(15, lesson.difficultyMix)).toEqual({ "1": 6, "2": 6, "3": 3 });
    expect(allocate(10, { a: 0.5, b: 0.3, c: 0.2 })).toEqual({ a: 5, b: 3, c: 2 });
  });
});

describe("buildGenerationPrompt", () => {
  const existing = ["What does 401 mean?", "Which code signals a missing resource?", "Fill the blank\nres.status(____)"];
  const { system, user } = buildGenerationPrompt(spec, lesson, existing);

  it("lists every existing prompt in the avoid list", () => {
    const avoid = user.slice(user.indexOf("Existing prompts to avoid"));
    expect(avoid).toContain("(3)");
    expect(avoid).toContain("- What does 401 mean?");
    expect(avoid).toContain("- Which code signals a missing resource?");
    expect(avoid).toContain("- Fill the blank res.status(____)");
  });

  it("states the exact type and difficulty counts that match the mix", () => {
    expect(user).toContain("Write exactly 15 cards.");
    expect(user).toContain("Type counts: 8 basic, 4 mcq, 3 cloze.");
    expect(user).toContain("Difficulty counts: 6 at difficulty 1, 6 at difficulty 2, 3 at difficulty 3.");
  });

  it("includes lesson context and sibling focus, not itself as a sibling", () => {
    expect(user).toContain("Lesson: Status codes [status-codes]");
    expect(user).toContain("Focus: 401 vs 403, 404 vs 410");
    expect(user).toContain("- Headers & caching: Cache-Control and ETag");
    expect(user).not.toContain("- Status codes:");
  });

  it("keeps the system prompt stable (cacheable) and embeds the card rules", () => {
    expect(system).toBe(GENERATION_SYSTEM);
    expect(system).toContain(CARD_RULES);
    expect(buildGenerationPrompt(spec, spec.lessons[1], []).system).toBe(system);
    expect(system).not.toContain("Status codes");
  });

  it("says (none) when nothing exists yet", () => {
    expect(buildGenerationPrompt(spec, lesson, []).user).toContain("Existing prompts to avoid (0)");
  });
});

describe("buildReviewPrompt / withValidationFeedback", () => {
  const cards: GeneratedCard[] = [
    { type: "basic", prompt: "Q1", answer: "A1", explanation: "E1", tags: ["http"], difficulty: 1 },
    { type: "mcq", prompt: "Q2", choices: ["a", "b", "c", "d"], answerIndex: 2, explanation: "E2", tags: [], difficulty: 2 },
  ];

  it("indexes every card and states the verdict count", () => {
    const { user } = buildReviewPrompt(cards, "Status codes");
    expect(user).toContain("Return exactly 2 verdict(s), indices 0-1.");
    expect(user).toContain('"index": 1');
    expect(user).toContain('"prompt": "Q2"');
  });

  it("appends validator issues to the user message only", () => {
    const base = buildReviewPrompt(cards);
    const retry = withValidationFeedback(base, ["cards.0.answer: answer must not be empty"]);
    expect(retry.system).toBe(base.system);
    expect(retry.user.startsWith(base.user)).toBe(true);
    expect(retry.user).toContain("- cards.0.answer: answer must not be empty");
  });
});
