import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardHashInput } from "@/lib/cards/schema";
import {
  CURATION_BATCH_SIZE,
  candidateReasons,
  candidatesFileSchema,
  chunk,
  curationFileSchema,
  finalizeCandidates,
  isHighAgainRate,
  isLowStability,
  mdCell,
  planApply,
  planCuration,
  renderReport,
  rowToCard,
  verdictToAction,
  type Candidate,
  type CardStats,
  type CurationFile,
  type SnapshotCard,
} from "@/lib/curation";
import { promptHash } from "@/lib/dedup";
import { buildCurationPrompt } from "@/lib/llm/prompts";
import { mockCurationProvider } from "@/lib/llm/providers";
import { curationBatchSchema, type CurationVerdict } from "@/lib/llm/schemas";

const stats = (s: Partial<CardStats>): CardStats => ({ reviews: 0, again: 0, state: 2, reps: 0, lapses: 0, stability: 10, ...s });

const candidate = (c: Partial<Candidate> & { cardId: number }): Candidate => ({
  lessonId: 1,
  lessonTitle: "Lesson",
  status: "active",
  card: { type: "basic", prompt: `Prompt ${c.cardId}?`, answer: "A.", explanation: "Because.", tags: ["t"], difficulty: 1 },
  flags: [],
  stats: null,
  reasons: [],
  siblings: [],
  ...c,
});

const verdict = (v: Partial<CurationVerdict>): CurationVerdict => ({
  index: 0,
  action: "keep",
  rationale: "Fine.",
  keepCardId: null,
  ...v,
});

const meta = { reviewer: "test-model", mock: true, createdAt: "2026-09-24T10:00:00.000Z" };

describe("selection thresholds", () => {
  it("Again rate needs >= 4 reviews and a rate >= 0.5", () => {
    expect(isHighAgainRate({ reviews: 4, again: 2 })).toBe(true);
    expect(isHighAgainRate({ reviews: 3, again: 3 })).toBe(false);
    expect(isHighAgainRate({ reviews: 10, again: 4 })).toBe(false);
    expect(isHighAgainRate({ reviews: 10, again: 5 })).toBe(true);
  });

  it("low stability needs Review state, stability < 3 and >= 6 reps", () => {
    expect(isLowStability({ state: 2, stability: 2.9, reps: 6 })).toBe(true);
    expect(isLowStability({ state: 2, stability: 3, reps: 6 })).toBe(false);
    expect(isLowStability({ state: 2, stability: 1, reps: 5 })).toBe(false);
    expect(isLowStability({ state: 3, stability: 1, reps: 9 })).toBe(false); // Relearning
    expect(isLowStability({ state: null, stability: 0, reps: 9 })).toBe(false);
  });

  it("collects every reason that applies, in a fixed order", () => {
    expect(candidateReasons(1, stats({ reviews: 6, again: 4, reps: 6, stability: 1 }))).toEqual([
      "flag",
      "again-rate",
      "low-stability",
    ]);
    expect(candidateReasons(0, null)).toEqual([]);
  });
});

describe("finalizeCandidates", () => {
  it("de-duplicates by card id, merging flags and siblings", () => {
    const out = finalizeCandidates([
      candidate({ cardId: 1, flags: [{ id: 1, reason: "wrong", note: null }], siblings: [{ id: 2, type: "basic", prompt: "x" }] }),
      candidate({ cardId: 1, flags: [{ id: 1, reason: "wrong", note: null }, { id: 5, reason: "unclear", note: "?" }], siblings: [{ id: 3, type: "basic", prompt: "y" }] }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].flags.map((f) => f.id)).toEqual([1, 5]);
    expect(out[0].siblings.map((s) => s.id)).toEqual([2, 3]);
    expect(out[0].reasons).toEqual(["flag"]);
  });

  it("drops retired cards, cards with no reason, and the card itself from its siblings", () => {
    const out = finalizeCandidates([
      candidate({ cardId: 1, status: "retired", flags: [{ id: 1, reason: "wrong", note: null }] }),
      candidate({ cardId: 2, stats: stats({ reviews: 10, again: 1 }), reasons: ["again-rate"] }),
      candidate({ cardId: 3, stats: stats({ reviews: 4, again: 2 }), siblings: [{ id: 3, type: "basic", prompt: "self" }] }),
    ]);
    expect(out.map((c) => c.cardId)).toEqual([3]);
    expect(out[0].siblings).toEqual([]);
  });

  it("orders flagged first, then worst Again rate, then lowest stability, and applies the limit", () => {
    const input = [
      candidate({ cardId: 1, stats: stats({ reviews: 4, again: 2, stability: 5 }) }),
      candidate({ cardId: 2, stats: stats({ reviews: 4, again: 4 }) }),
      candidate({ cardId: 3, flags: [{ id: 9, reason: "unclear", note: null }] }),
      candidate({ cardId: 4, stats: stats({ reviews: 4, again: 2, stability: 1 }) }),
    ];
    expect(finalizeCandidates(input).map((c) => c.cardId)).toEqual([3, 2, 4, 1]);
    expect(finalizeCandidates(input, 2).map((c) => c.cardId)).toEqual([3, 2]);
  });

  it("parses the test fixture", () => {
    const raw = JSON.parse(readFileSync(join(__dirname, "fixtures", "curation-candidates.json"), "utf8"));
    const parsed = candidatesFileSchema.parse(raw);
    expect(finalizeCandidates(parsed.candidates).map((c) => c.cardId)).toEqual([101, 201, 204, 102, 104]);
  });
});

describe("chunk", () => {
  it("splits into batches of 8 by default", () => {
    const batches = chunk(Array.from({ length: 17 }, (_, i) => i));
    expect(CURATION_BATCH_SIZE).toBe(8);
    expect(batches.map((b) => b.length)).toEqual([8, 8, 1]);
  });
});

describe("rowToCard", () => {
  it("unpacks mcq and cloze payloads", () => {
    const base = { prompt: "P", answer: "B", explanation: "E", tags: ["t"], difficulty: 2 };
    expect(rowToCard({ ...base, type: "mcq", payload: { choices: ["A", "B", "C", "D"], answerIndex: 1 } })).toEqual({
      type: "mcq",
      prompt: "P",
      explanation: "E",
      tags: ["t"],
      difficulty: 2,
      choices: ["A", "B", "C", "D"],
      answerIndex: 1,
    });
    expect(rowToCard({ ...base, type: "cloze", answer: "1", payload: { code: "x = ____", language: "ts" } })).toMatchObject({
      type: "cloze",
      code: "x = ____",
      language: "ts",
      answer: "1",
    });
  });
});

describe("verdictToAction", () => {
  const c = candidate({ cardId: 10, siblings: [{ id: 11, type: "basic", prompt: "Sibling?" }], reasons: ["flag"] });

  it("keeps a valid fix", () => {
    const card = { type: "basic" as const, prompt: "Better?", answer: "Yes.", explanation: "Why.", tags: ["t"], difficulty: 1 };
    const a = verdictToAction(c, verdict({ action: "fix", card }), "m");
    expect(a).toMatchObject({ action: "fix", cardId: 10, card, model: "m", prompt: "Prompt 10?" });
  });

  it("downgrades an invalid or missing fix to keep with a note", () => {
    const bad = verdictToAction(
      c,
      verdict({
        action: "fix",
        rationale: "Rewrote.",
        card: { type: "cloze", prompt: "Fill.", code: "a = ____; b = ____;", language: "js", answer: "1", explanation: "E", tags: [], difficulty: 1 },
      }),
      "m",
    );
    expect(bad.action).toBe("keep");
    expect(bad.rationale).toBe("Rewrote.");
    expect(bad.action === "keep" && bad.note).toMatch(/fix downgraded: invalid card .*2 blank/);
    const missing = verdictToAction(c, verdict({ action: "fix" }), "m");
    expect(missing.action === "keep" && missing.note).toBe("fix downgraded: no card supplied");
  });

  it("accepts a merge into a sibling and downgrades any other merge", () => {
    expect(verdictToAction(c, verdict({ action: "merge", keepCardId: 11 }), "m")).toMatchObject({ action: "merge", keepCardId: 11 });
    for (const keepCardId of [null, 10, 99]) {
      const a = verdictToAction(c, verdict({ action: "merge", keepCardId }), "m");
      expect(a.action).toBe("keep");
      expect(a.action === "keep" && a.note).toMatch(/^merge downgraded/);
    }
  });

  it("flattens the rationale to one line", () => {
    expect(verdictToAction(c, verdict({ action: "retire", rationale: " Out of\nscope. " }), "m").rationale).toBe("Out of scope.");
  });
});

describe("planCuration", () => {
  it("maps verdicts by index, skips failed batches and missing indices, first verdict wins", () => {
    const a = candidate({ cardId: 1 });
    const b = candidate({ cardId: 2 });
    const c = candidate({ cardId: 3 });
    const file = planCuration(
      [
        { ok: true, model: "m1", candidates: [a, b], verdicts: [verdict({ index: 0, action: "retire" }), verdict({ index: 0, action: "keep" })] },
        { ok: false, model: "m2", candidates: [c], error: "refused" },
      ],
      meta,
    );
    expect(file.actions).toHaveLength(1);
    expect(file.actions[0]).toMatchObject({ cardId: 1, action: "retire", model: "m1" });
    expect(file.skipped).toEqual([
      { cardId: 2, prompt: "Prompt 2?", error: "no verdict for index 1" },
      { cardId: 3, prompt: "Prompt 3?", error: "refused" },
    ]);
    expect(curationFileSchema.parse(file)).toEqual(file);
  });

  it("downgrades a merge whose kept card is also removed (no chains or cycles)", () => {
    const a = candidate({ cardId: 1, siblings: [{ id: 2, type: "basic", prompt: "B" }] });
    const b = candidate({ cardId: 2, siblings: [{ id: 1, type: "basic", prompt: "A" }] });
    const file = planCuration(
      [
        {
          ok: true,
          model: "m",
          candidates: [a, b],
          verdicts: [verdict({ index: 0, action: "merge", keepCardId: 2 }), verdict({ index: 1, action: "merge", keepCardId: 1 })],
        },
      ],
      meta,
    );
    expect(file.actions.map((x) => x.action)).toEqual(["keep", "keep"]);
  });
});

describe("mock curator + prompt", () => {
  it("produces a schema-valid verdict per card exercising every action", async () => {
    const raw = JSON.parse(readFileSync(join(__dirname, "fixtures", "curation-candidates.json"), "utf8"));
    const items = finalizeCandidates(candidatesFileSchema.parse(raw).candidates);
    const result = await mockCurationProvider.curate({ items, reviewer: "fable" });
    if (!result.ok) throw new Error(result.error);
    expect(curationBatchSchema.parse({ verdicts: result.verdicts }).verdicts).toHaveLength(items.length);
    const file = planCuration([{ ok: true, model: result.model, candidates: items, verdicts: result.verdicts }], meta);
    expect(file.actions.map((a) => [a.cardId, a.action])).toEqual([
      [101, "keep"],
      [201, "fix"],
      [204, "retire"],
      [102, "merge"],
      [104, "keep"],
    ]);
  });

  it("the prompt carries card, flags, stats and siblings", () => {
    const c = candidate({
      cardId: 42,
      flags: [{ id: 1, reason: "wrong", note: "Should be 410." }],
      stats: stats({ reviews: 8, again: 4 }),
      reasons: ["flag", "again-rate"],
      siblings: [{ id: 43, type: "mcq", prompt: "Sibling prompt?" }],
    });
    const { user, system } = buildCurationPrompt([c]);
    expect(system).toMatch(/merge/);
    expect(user).toContain('"cardId": 42');
    expect(user).toContain("Should be 410.");
    expect(user).toContain('"againRate": 0.5');
    expect(user).toContain("Sibling prompt?");
    expect(user).toContain("indices 0-0");
  });
});

describe("planApply", () => {
  const fixCard = { type: "basic" as const, prompt: "Fixed prompt?", answer: "A.", explanation: "E.", tags: ["t"], difficulty: 1 };
  const base = { lessonId: 1, lessonTitle: "L", prompt: "Old?", reasons: ["flag" as const], rationale: "r", model: "m" };
  const file = (actions: CurationFile["actions"]): CurationFile => ({ version: 1, ...meta, actions, skipped: [] });
  const snap = (id: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({
    id,
    lessonId: 1,
    promptHash: `h${id}`,
    status: "active",
    ...extra,
  });

  it("plans every action kind and resolves flags on every touched card", () => {
    const plan = planApply(
      file([
        { action: "fix", cardId: 1, ...base, card: fixCard },
        { action: "merge", cardId: 2, ...base, keepCardId: 5 },
        { action: "retire", cardId: 3, ...base },
        { action: "keep", cardId: 4, ...base },
      ]),
      [snap(1, { status: "flagged" }), snap(2), snap(3), snap(4), snap(5)],
    );
    expect(plan.warnings).toEqual([]);
    expect(plan.ops.map((o) => o.kind)).toEqual(["fix", "retire", "retire", "keep"]);
    expect(plan.resolveFlagsFor).toEqual([1, 2, 3, 4]);
    const fix = plan.ops[0];
    expect(fix.kind === "fix" && fix.columns).toMatchObject({
      prompt: "Fixed prompt?",
      answer: "A.",
      payload: {},
      promptHash: promptHash(cardHashInput(fixCard)),
    });
  });

  it("skips a fix whose new hash collides with another card in the lesson (retired included)", () => {
    const h = promptHash(cardHashInput(fixCard));
    const plan = planApply(file([{ action: "fix", cardId: 1, ...base, card: fixCard }]), [
      snap(1),
      snap(9, { promptHash: h, status: "retired" }),
    ]);
    expect(plan.ops).toEqual([]);
    expect(plan.resolveFlagsFor).toEqual([]);
    expect(plan.warnings[0]).toMatch(/collides with card 9/);
  });

  it("allows a fix that keeps the card's own hash, and a clash in another lesson", () => {
    const h = promptHash(cardHashInput(fixCard));
    const plan = planApply(file([{ action: "fix", cardId: 1, ...base, card: fixCard }]), [
      snap(1, { promptHash: h }),
      snap(9, { promptHash: h, lessonId: 2 }),
    ]);
    expect(plan.ops).toHaveLength(1);
  });

  it("skips the second of two fixes that land on the same hash", () => {
    const plan = planApply(
      file([
        { action: "fix", cardId: 1, ...base, card: fixCard },
        { action: "fix", cardId: 2, ...base, card: fixCard },
      ]),
      [snap(1), snap(2)],
    );
    expect(plan.ops.map((o) => o.cardId)).toEqual([1]);
    expect(plan.warnings[0]).toMatch(/collides with the fix for card 1/);
  });

  it("skips missing, moved, already retired and duplicate cards, and merges into a gone card", () => {
    const plan = planApply(
      file([
        { action: "retire", cardId: 1, ...base },
        { action: "retire", cardId: 2, ...base },
        { action: "keep", cardId: 3, ...base },
        { action: "merge", cardId: 4, ...base, keepCardId: 6 },
        { action: "merge", cardId: 5, ...base, keepCardId: 7 },
        { action: "keep", cardId: 8, ...base },
        { action: "retire", cardId: 8, ...base },
      ]),
      [snap(2, { lessonId: 3 }), snap(3, { status: "retired" }), snap(4), snap(5), snap(6, { status: "retired" }), snap(7, { lessonId: 2 }), snap(8)],
    );
    expect(plan.ops.map((o) => [o.cardId, o.kind])).toEqual([[8, "keep"]]);
    expect(plan.warnings).toHaveLength(6);
    expect(plan.warnings.join("\n")).toMatch(/card 1 .*not found/);
    expect(plan.warnings.join("\n")).toMatch(/card 2 .*moved/);
    expect(plan.warnings.join("\n")).toMatch(/card 3 .*already retired/);
    expect(plan.warnings.join("\n")).toMatch(/card 4 .*missing or retired/);
    expect(plan.warnings.join("\n")).toMatch(/card 5 .*not in lesson/);
    expect(plan.warnings.join("\n")).toMatch(/card 8 .*duplicate/);
  });

  it("re-validates fix cards from a hand-edited file", () => {
    const bad = { ...fixCard, type: "mcq" as const, choices: ["a", "a", "b", "c"], answerIndex: 0 };
    const plan = planApply(file([{ action: "fix", cardId: 1, ...base, card: bad }]), [snap(1)]);
    expect(plan.ops).toEqual([]);
    expect(plan.warnings[0]).toMatch(/invalid card/);
  });
});

describe("renderReport", () => {
  it("renders a table row per action with escaped cells, fixes and skipped sections", () => {
    const file: CurationFile = {
      version: 1,
      ...meta,
      actions: [
        { action: "fix", cardId: 1, lessonId: 1, lessonTitle: "L", prompt: "a | b\nc", reasons: ["flag"], rationale: "r", model: "m", card: { type: "basic", prompt: "New?", answer: "Ans", explanation: "E", tags: [], difficulty: 1 } },
        { action: "merge", cardId: 2, lessonId: 1, lessonTitle: "L", prompt: "p", reasons: ["again-rate"], rationale: "dup", model: "m", keepCardId: 7 },
        { action: "keep", cardId: 3, lessonId: 1, lessonTitle: "L", prompt: "q", reasons: ["low-stability"], rationale: "ok", model: "m", note: "fix downgraded: x" },
      ],
      skipped: [{ cardId: 4, prompt: "s", error: "refused" }],
    };
    const md = renderReport(file, "content/curation/2026-09-24.json");
    expect(md).toContain("# Curation report 2026-09-24");
    expect(md).toContain("1 fix, 1 merge, 0 retire, 1 keep. 1 skipped.");
    expect(md).toContain("| #1 a \\| b c | L | flag | fix | r |");
    expect(md).toContain("merge → #7");
    expect(md).toContain("keep (downgraded)");
    expect(md).toContain("## Fixes");
    expect(md).toContain("- After (basic): New?");
    expect(md).toContain("## Skipped");
    expect(md).toContain("pnpm curate --apply content/curation/2026-09-24.json");
  });

  it("mdCell escapes pipes and newlines", () => {
    expect(mdCell("a|b\r\nc")).toBe("a\\|b c");
    expect(mdCell("")).toBe(" ");
  });
});
