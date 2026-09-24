import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardHashInput, seedFileSchema, type CardInput } from "@/lib/cards/schema";
import { promptHash } from "@/lib/dedup";
import { answerIndexHistogram, lintSeedFile, median, mcqLengthWarning } from "../scripts/lib/content";

const seedDir = join(process.cwd(), "content", "seed");
const files = readdirSync(seedDir)
  .filter((f) => f.endsWith(".json"))
  .sort();

describe("content/seed", () => {
  it("has at least one seed file", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file} matches the seed schema`, () => {
      const raw = JSON.parse(readFileSync(join(seedDir, file), "utf8"));
      const result = seedFileSchema.safeParse(raw);
      if (!result.success) {
        const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
        throw new Error(`Invalid seed file ${file}:\n${issues}`);
      }
      const hashes = result.data.cards.map((c) => promptHash(cardHashInput(c)));
      expect(new Set(hashes).size, `duplicate prompts in ${file}`).toBe(hashes.length);
      // O10 lint: reported, never fatal.
      const warnings = lintSeedFile(file, result.data);
      if (warnings.length > 0) {
        console.warn(`[lint] ${file}: long correct MCQ choice in card(s) ${warnings.map((w) => `#${w.index}`).join(", ")}`);
      }
    });
  }
});

const mcq = (choices: string[], answerIndex: number): CardInput => ({
  type: "mcq",
  prompt: "q",
  choices,
  answerIndex,
  explanation: "e",
  tags: [],
  difficulty: 1,
  generatorModel: "human-seed",
});

describe("content lint (O10)", () => {
  it("median handles odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it("warns when the correct choice is > 1.5x the median choice length", () => {
    // lengths 4, 4, 4, 20 -> median 4; 20 > 6
    const long = mcq(["aaaa", "bbbb", "cccc", "the long correct one"], 3);
    expect(mcqLengthWarning(long)).toMatch(/5\.0x the median/);
    // exactly 1.5x is not flagged: lengths 4, 4, 4, 6 -> median 4, 6 = 1.5 * 4
    expect(mcqLengthWarning(mcq(["aaaa", "bbbb", "cccc", "dddddd"], 3))).toBeNull();
    // a long distractor is fine
    expect(mcqLengthWarning(mcq(["aaaa", "bbbb", "cccc", "the long wrong one"], 0))).toBeNull();
    expect(mcqLengthWarning({ type: "basic", prompt: "q", answer: "a", explanation: "e", tags: [], difficulty: 1, generatorModel: "x" })).toBeNull();
  });

  it("lintSeedFile reports card indexes and never throws", () => {
    const data = seedFileSchema.parse({
      track: { slug: "t", title: "T" },
      module: { slug: "m", title: "M" },
      lesson: { slug: "l", title: "L" },
      cards: [mcq(["a1", "b2", "c3", "a much longer correct answer"], 3), mcq(["a1", "b2", "c3", "d4"], 1)],
    });
    expect(lintSeedFile("x.json", data).map((w) => w.index)).toEqual([0]);
  });

  it("answer-index histogram counts MCQs per position", () => {
    const cardsIn = [mcq(["a", "b", "c", "d"], 1), mcq(["a", "b", "c", "d"], 1), mcq(["a", "b", "c", "d"], 3)];
    expect(answerIndexHistogram(cardsIn)).toEqual([0, 2, 0, 1]);
  });
});
