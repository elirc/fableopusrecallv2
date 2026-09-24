import { getDb } from "@/db";
import { toCardRow } from "@/lib/cards/schema";
import { DuplicateHashError, planSeed } from "@/lib/seed-plan";
import { parseArgs } from "./lib/args";
import {
  applyLessonCards,
  drizzleStore,
  loadSeedFiles,
  printErrors,
  toPlanRow,
  type ApplyResult,
  type LoadedSeedFile,
} from "./lib/content";
import { loadEnv } from "./lib/env";

loadEnv();

const USAGE = "usage: pnpm seed [--retire-missing] [--no-update] [--dry-run]";

// Syncs content/seed into the database, one lesson at a time, keyed by prompt_hash:
//   new hash -> insert card + empty card_states (one statement)
//   same hash, different content -> update the content columns (never card_states); --no-update skips
//   seed card in the DB but not in the file -> reported; --retire-missing sets status = 'retired'
// Every run ends by backfilling card_states for any card that has none.

type Row = { label: string; result: ApplyResult };

function lessonKey(f: LoadedSeedFile): string {
  return `${f.data.track.slug}/${f.data.module.slug}/${f.data.lesson.slug}`;
}

function printTable(rows: Row[], retireMissing: boolean): void {
  const header = ["file", "total", "insert", "update", "unchanged", "missing", retireMissing ? "retired" : "outdated"];
  const body = rows.map(({ label, result: r }) => [
    label,
    String(r.total),
    String(r.inserted),
    String(r.updated),
    String(r.skipped),
    String(r.missing),
    String(retireMissing ? r.retired : r.outdated),
  ]);
  const sum = (c: number) => String(body.reduce((n, row) => n + Number(row[c]), 0));
  const total = [`${rows.length} lesson(s)`, ...[1, 2, 3, 4, 5, 6].map(sum)];
  const table = [header, ...body, total];
  const widths = header.map((_, c) => Math.max(...table.map((row) => row[c].length)));
  const line = (row: string[]) => row.map((cell, c) => (c === 0 ? cell.padEnd(widths[c]) : cell.padStart(widths[c]))).join("  ");
  console.log([line(header), line(widths.map((w) => "-".repeat(w))), ...body.map(line), line(total)].join("\n"));
}

function printDetails(rows: Row[], retireMissing: boolean): void {
  for (const { label, result } of rows) {
    for (const u of result.updates) console.log(`  ~ ${label}: updated [${u.changed.join(", ")}] "${u.prompt}"`);
    for (const p of result.missingPrompts) {
      console.log(`  ${retireMissing ? "x" : "?"} ${label}: ${retireMissing ? "retired" : "in DB, not in file"} "${p}"`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { boolean: ["retire-missing", "no-update", "dry-run"] });
  if (args.positionals.length > 0) throw new Error(`unexpected argument ${args.positionals[0]}\n${USAGE}`);
  const retireMissing = args.flags["retire-missing"];
  const update = !args.flags["no-update"];
  const dryRun = args.flags["dry-run"];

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

  // Group by lesson so "missing from file" is judged against every file that targets the lesson.
  const byLesson = new Map<string, LoadedSeedFile[]>();
  for (const f of ok) byLesson.set(lessonKey(f), [...(byLesson.get(lessonKey(f)) ?? []), f]);

  // Fail before any write if a lesson has two cards with the same prompt_hash.
  const dupes: string[] = [];
  for (const files of byLesson.values()) {
    try {
      planSeed([], files.flatMap((f) => f.data.cards.map((card) => toPlanRow(toCardRow(card, 0)))));
    } catch (err) {
      if (!(err instanceof DuplicateHashError)) throw err;
      dupes.push(`${files.map((f) => f.file).join("+")}: ${err.message}`);
    }
  }
  if (dupes.length > 0) throw new Error(`nothing was written.\n${dupes.join("\n")}`);

  const store = drizzleStore(getDb());
  const rows: Row[] = [];
  for (const files of byLesson.values()) {
    const result = await applyLessonCards(
      store,
      files[0].data,
      (lessonId) => files.flatMap((f) => f.data.cards.map((card) => toCardRow(card, lessonId))),
      { update, retireMissing, dryRun },
    );
    rows.push({ label: files.map((f) => f.file).join("+"), result });
  }

  if (dryRun) console.log("Seed plan (dry run: database untouched)\n");
  printTable(rows, retireMissing);
  printDetails(rows, retireMissing);
  if (!update) {
    const outdated = rows.reduce((n, r) => n + r.result.outdated, 0);
    if (outdated > 0) console.log(`\n--no-update: ${outdated} card(s) differ from their seed file and were left as is.`);
  }
  const missing = rows.reduce((n, r) => n + r.result.missing, 0);
  if (missing > 0 && !retireMissing) console.log(`\n${missing} seed card(s) in the DB are not in any file; re-run with --retire-missing to retire them.`);

  if (dryRun) return;
  const repaired = await store.backfillCardStates();
  console.log(`\ncard_states backfill: ${repaired} orphan card(s) repaired.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
