import { getDb } from "@/db";
import { toCardRow, type SeedFile } from "@/lib/cards/schema";
import { drizzleStore, insertLessonCards, loadSeedFiles, printErrors, type ContentStore } from "./lib/content";
import { loadEnv } from "./lib/env";

loadEnv();

type FileResult = { file: string; inserted: number; skipped: number; total: number };

async function seedFile(store: ContentStore, file: string, data: SeedFile): Promise<FileResult> {
  const result = await insertLessonCards(store, data, (lessonId) => data.cards.map((card) => toCardRow(card, lessonId)));
  return { file, ...result };
}

async function main() {
  const { ok, errors } = loadSeedFiles();
  if (errors.length > 0) {
    console.error(`${errors.length} invalid seed file(s); nothing was written.`);
    printErrors(errors);
    process.exit(1);
  }
  if (ok.length === 0) {
    console.log("No seed files found in content/seed.");
    return;
  }

  const store = drizzleStore(getDb());
  const results: FileResult[] = [];
  for (const { file, data } of ok) {
    const result = await seedFile(store, file, data);
    results.push(result);
    console.log(`${file}: +${result.inserted} inserted, ${result.skipped} already present (${result.total} in file)`);
  }
  const inserted = results.reduce((n, r) => n + r.inserted, 0);
  const skipped = results.reduce((n, r) => n + r.skipped, 0);
  console.log(`\n${results.length} file(s): ${inserted} cards inserted, ${skipped} skipped as existing.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
