// Export cards to Anki's plain-text import format.
//
//   pnpm export:anki [--from-seed] [--out <path>] [--status active|all]
//
// Default: active cards from the database. `--from-seed` reads content/seed/*.json
// (validated with seedFileSchema) and needs no DATABASE_URL. See src/lib/anki.ts for
// how to map cloze rows onto Anki's Cloze note type when importing.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { asc, eq } from "drizzle-orm";
import { formatAnkiFile, toAnkiRow, type AnkiCardInput, type AnkiContext, type AnkiRow } from "@/lib/anki";
import { localDayISO, isValidTimeZone } from "@/lib/dates";
import { loadSeedFiles, printErrors } from "./lib/content";
import { loadEnv } from "./lib/env";

loadEnv();

type Args = { fromSeed: boolean; out: string | null; status: "active" | "all" };
type Entry = { card: AnkiCardInput; ctx: AnkiContext };

function usage(message: string): never {
  console.error(`${message}\nUsage: pnpm export:anki [--from-seed] [--out <path>] [--status active|all]`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const args: Args = { fromSeed: false, out: null, status: "active" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") continue;
    if (a === "--from-seed") args.fromSeed = true;
    else if (a === "--out") {
      const v = argv[++i];
      if (!v) usage("--out needs a path");
      args.out = v;
    } else if (a === "--status") {
      const v = argv[++i];
      if (v !== "active" && v !== "all") usage("--status must be 'active' or 'all'");
      args.status = v;
    } else usage(`Unknown argument: ${a}`);
  }
  return args;
}

function fromSeed(): Entry[] {
  const { ok, errors } = loadSeedFiles();
  if (errors.length > 0) {
    console.error(`${errors.length} invalid seed file(s); nothing was exported.`);
    printErrors(errors);
    process.exit(1);
  }
  return ok.flatMap(({ data }) => {
    const ctx = { trackSlug: data.track.slug, moduleSlug: data.module.slug, lessonSlug: data.lesson.slug };
    return data.cards.map((card) => ({ card, ctx }));
  });
}

async function fromDb(status: Args["status"]): Promise<Entry[]> {
  // Imported lazily so --from-seed never touches the DB client.
  const { getDb } = await import("@/db");
  const { cards, lessons, modules, tracks } = await import("@/db/schema");
  const db = getDb();
  const query = db
    .select({
      card: cards,
      trackSlug: tracks.slug,
      moduleSlug: modules.slug,
      lessonSlug: lessons.slug,
    })
    .from(cards)
    .innerJoin(lessons, eq(cards.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(tracks, eq(modules.trackId, tracks.id))
    .orderBy(asc(tracks.sortOrder), asc(modules.sortOrder), asc(lessons.sortOrder), asc(cards.id));
  const rows = status === "active" ? await query.where(eq(cards.status, "active")) : await query;

  const entries: Entry[] = [];
  for (const { card, trackSlug, moduleSlug, lessonSlug } of rows) {
    const base = { prompt: card.prompt, explanation: card.explanation, tags: card.tags };
    let input: AnkiCardInput | null = null;
    if (card.type === "basic") input = { type: "basic", ...base, answer: card.answer };
    else if (card.type === "mcq" && card.payload.choices && card.payload.answerIndex !== undefined)
      input = { type: "mcq", ...base, choices: card.payload.choices, answerIndex: card.payload.answerIndex };
    else if (card.type === "cloze" && card.payload.code !== undefined)
      input = { type: "cloze", ...base, code: card.payload.code, answer: card.answer };
    if (!input) {
      console.warn(`skipping card ${card.id}: ${card.type} payload is incomplete`);
      continue;
    }
    entries.push({ card: input, ctx: { trackSlug, moduleSlug, lessonSlug } });
  }
  return entries;
}

function today(): string {
  const tz = process.env.RECALL_TIMEZONE;
  return localDayISO(new Date(), tz && isValidTimeZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const entries = args.fromSeed ? fromSeed() : await fromDb(args.status);

  const counts: Record<AnkiCardInput["type"], number> = { basic: 0, mcq: 0, cloze: 0 };
  const rows: AnkiRow[] = entries.map(({ card, ctx }) => {
    counts[card.type]++;
    return toAnkiRow(card, ctx);
  });

  const out = resolve(args.out ?? join("exports", `recall-${today()}.txt`));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, formatAnkiFile(rows), "utf8");

  const source = args.fromSeed ? "content/seed" : `database (status: ${args.status})`;
  console.log(`Exported ${rows.length} card(s) from ${source} to ${out}`);
  console.log(`  basic: ${counts.basic}  mcq: ${counts.mcq}  cloze: ${counts.cloze}`);
  if (counts.cloze > 0) {
    console.log("  Note: cloze rows need Anki's Cloze note type on import (see src/lib/anki.ts).");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
