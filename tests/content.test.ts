import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardHashInput, seedFileSchema } from "@/lib/cards/schema";
import { promptHash } from "@/lib/dedup";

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
    });
  }
});
