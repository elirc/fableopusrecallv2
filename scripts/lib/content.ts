import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { seedFileSchema, type SeedFile } from "@/lib/cards/schema";

export const SEED_DIR = join(process.cwd(), "content", "seed");

export type LoadedSeedFile = { file: string; data: SeedFile };
export type SeedFileError = { file: string; issues: string[] };

export function listSeedFiles(dir = SEED_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
}

export function loadSeedFiles(dir = SEED_DIR): { ok: LoadedSeedFile[]; errors: SeedFileError[] } {
  const ok: LoadedSeedFile[] = [];
  const errors: SeedFileError[] = [];
  for (const file of listSeedFiles(dir)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (err) {
      errors.push({ file, issues: [`invalid JSON: ${err instanceof Error ? err.message : String(err)}`] });
      continue;
    }
    const result = seedFileSchema.safeParse(raw);
    if (result.success) {
      ok.push({ file, data: result.data });
    } else {
      errors.push({ file, issues: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) });
    }
  }
  return { ok, errors };
}

export function printErrors(errors: SeedFileError[]): void {
  for (const e of errors) {
    console.error(`\n${e.file}`);
    for (const issue of e.issues) console.error(`  - ${issue}`);
  }
}
