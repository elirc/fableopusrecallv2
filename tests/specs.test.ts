import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seedFileSchema } from "@/lib/cards/schema";
import { generationSpecSchema } from "@/lib/llm/schemas";

const specDir = join(process.cwd(), "content", "specs");
const seedDir = join(process.cwd(), "content", "seed");
const specFiles = readdirSync(specDir)
  .filter((f) => f.endsWith(".json"))
  .sort();

// track/module/lesson slug triples that exist in content/seed
const seedLessons = new Set(
  readdirSync(seedDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const data = seedFileSchema.parse(JSON.parse(readFileSync(join(seedDir, f), "utf8")));
      return `${data.track.slug}/${data.module.slug}/${data.lesson.slug}`;
    }),
);

describe("content/specs", () => {
  it("has a spec for each of the six seeded tracks", () => {
    expect(specFiles.length).toBeGreaterThanOrEqual(6);
  });

  for (const file of specFiles) {
    it(`${file} validates and only names lessons that exist in content/seed`, () => {
      const result = generationSpecSchema.safeParse(JSON.parse(readFileSync(join(specDir, file), "utf8")));
      if (!result.success) {
        throw new Error(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
      }
      expect(file).toBe(`${result.data.track.slug}.json`);
      for (const l of result.data.lessons) {
        const key = `${result.data.track.slug}/${l.module.slug}/${l.lesson.slug}`;
        expect(seedLessons.has(key), `${key} not in content/seed`).toBe(true);
      }
    });
  }
});
