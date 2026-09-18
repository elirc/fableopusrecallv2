import { eq } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { cards, cardStates, lessons, modules, tracks } from "@/db/schema";
import { toCardRow, type SeedFile } from "@/lib/cards/schema";
import { emptyStateRow } from "@/lib/fsrs";
import { loadSeedFiles, printErrors } from "./lib/content";
import { loadEnv } from "./lib/env";

loadEnv();

type FileResult = { file: string; inserted: number; skipped: number; total: number };

async function upsertHierarchy(db: Db, data: SeedFile): Promise<number> {
  const [track] = await db
    .insert(tracks)
    .values({
      slug: data.track.slug,
      title: data.track.title,
      description: data.track.description,
      sortOrder: data.track.sortOrder,
    })
    .onConflictDoUpdate({
      target: tracks.slug,
      set: { title: data.track.title, description: data.track.description, sortOrder: data.track.sortOrder },
    })
    .returning({ id: tracks.id });

  const [mod] = await db
    .insert(modules)
    .values({ trackId: track.id, slug: data.module.slug, title: data.module.title, sortOrder: data.module.sortOrder })
    .onConflictDoUpdate({
      target: [modules.trackId, modules.slug],
      set: { title: data.module.title, sortOrder: data.module.sortOrder },
    })
    .returning({ id: modules.id });

  const [lesson] = await db
    .insert(lessons)
    .values({ moduleId: mod.id, slug: data.lesson.slug, title: data.lesson.title, sortOrder: data.lesson.sortOrder })
    .onConflictDoUpdate({
      target: [lessons.moduleId, lessons.slug],
      set: { title: data.lesson.title, sortOrder: data.lesson.sortOrder },
    })
    .returning({ id: lessons.id });

  return lesson.id;
}

async function seedFile(db: Db, file: string, data: SeedFile): Promise<FileResult> {
  const lessonId = await upsertHierarchy(db, data);

  const existing = await db.select({ hash: cards.promptHash }).from(cards).where(eq(cards.lessonId, lessonId));
  const seen = new Set(existing.map((r) => r.hash));

  const rows = [];
  let skipped = 0;
  for (const card of data.cards) {
    const row = toCardRow(card, lessonId);
    if (seen.has(row.promptHash)) {
      skipped++;
      continue;
    }
    seen.add(row.promptHash);
    rows.push(row);
  }

  if (rows.length > 0) {
    const inserted = await db.insert(cards).values(rows).returning({ id: cards.id });
    const now = new Date();
    await db.insert(cardStates).values(inserted.map((r) => emptyStateRow(r.id, now)));
  }

  return { file, inserted: rows.length, skipped, total: data.cards.length };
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

  const db = getDb();
  const results: FileResult[] = [];
  for (const { file, data } of ok) {
    const result = await seedFile(db, file, data);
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
