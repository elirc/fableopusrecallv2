import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { getDb } from "@/db";
import {
  candidatesFileSchema,
  chunk,
  countActions,
  curationFileSchema,
  finalizeCandidates,
  planApply,
  planCuration,
  renderReport,
  summarizeApply,
  type BatchOutcome,
  type Candidate,
  type CurationFile,
  type SnapshotCard,
} from "@/lib/curation";
import { isValidTimeZone, localDayISO } from "@/lib/dates";
import { REVIEWER_KEYS, getCurationProvider, isMockEnabled, type ReviewerKey } from "@/lib/llm/providers";
import { applyCurationPlan, loadApplySnapshot, selectCurationCandidates } from "@/lib/queries/curation";
import { parseArgs, parseList } from "./lib/args";
import { log, runMain } from "./lib/cli";
import { loadEnv } from "./lib/env";

// `pnpm curate`: reviews problem cards and writes content/curation/<date>.{json,md}; applies nothing.
// `pnpm curate --apply <file.json> [--dry-run]`: applies a reviewed curation file in one db.batch.
// See docs/PLAN-M2-M4.md §M3 and src/lib/curation.ts.

const USAGE = [
  "usage: pnpm curate [--mock] [--limit N] [--reviewer fable|opus] [--from-file <candidates.json>]",
  "       pnpm curate --apply content/curation/<date>.json [--dry-run]",
].join("\n");

const CURATION_DIR = join(process.cwd(), "content", "curation");
/** Mock runs never land next to real reports (gitignored). */
const MOCK_CURATION_DIR = join(CURATION_DIR, "_mock");

function today(): string {
  const tz = process.env.RECALL_TIMEZONE;
  return localDayISO(new Date(), tz && isValidTimeZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** content/curation/<date>.json, or <date>-2.json ... when a report for today already exists. */
function outputBase(dir: string, date: string): string {
  for (let n = 1; ; n++) {
    const base = join(dir, n === 1 ? date : `${date}-${n}`);
    if (!existsSync(`${base}.json`) && !existsSync(`${base}.md`)) return base;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`cannot read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function parseLimit(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--limit must be a positive integer, got "${value}"`);
  return n;
}

async function loadCandidatesFrom(fromFile: string | undefined, limit: number | undefined): Promise<Candidate[]> {
  if (fromFile) {
    const parsed = candidatesFileSchema.safeParse(readJson(fromFile));
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 10).map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
      throw new Error(`${fromFile} is not a valid candidates file:\n${issues.join("\n")}`);
    }
    log(`Candidates from ${fromFile} (${parsed.data.candidates.length} listed).`);
    return finalizeCandidates(parsed.data.candidates, limit);
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set: selection needs the database. Use --from-file <candidates.json> to run without one.");
  }
  return selectCurationCandidates(getDb(), limit);
}

async function runCurate(args: ReturnType<typeof parseArgs>): Promise<void> {
  const mock = isMockEnabled(args.flags.mock);
  const [reviewer] = parseList<ReviewerKey>(args.strings.reviewer, REVIEWER_KEYS, ["fable"]);
  const limit = parseLimit(args.strings.limit);
  const candidates = await loadCandidatesFrom(args.strings["from-file"], limit);

  const byReason = { flag: 0, "again-rate": 0, "low-stability": 0 };
  for (const c of candidates) for (const r of c.reasons) byReason[r]++;
  log(
    `${candidates.length} candidate(s): ${byReason.flag} flagged, ${byReason["again-rate"]} high Again-rate, ${byReason["low-stability"]} low stability.`,
  );
  if (candidates.length === 0) {
    log("Nothing to curate.");
    return;
  }

  const provider = getCurationProvider(mock, log);
  const batches = chunk(candidates);
  const outcomes: BatchOutcome[] = [];
  for (const [i, batch] of batches.entries()) {
    log(`Batch ${i + 1}/${batches.length}: ${batch.length} card(s) -> ${provider.name} ${reviewer}`);
    const result = await provider.curate({ items: batch, reviewer });
    outcomes.push(
      result.ok
        ? { ok: true, model: result.model, candidates: batch, verdicts: result.verdicts }
        : { ok: false, model: result.model, candidates: batch, error: result.error },
    );
  }

  const models = [...new Set(outcomes.map((o) => o.model))].join(", ");
  const file = planCuration(outcomes, { reviewer: models, mock, createdAt: new Date().toISOString() });
  const dir = mock ? MOCK_CURATION_DIR : CURATION_DIR;
  mkdirSync(dir, { recursive: true });
  const date = today();
  const base = outputBase(dir, date);
  const jsonPath = `${base}.json`;
  const mdPath = `${base}.md`;
  const relJson = relative(process.cwd(), jsonPath).replace(/\\/g, "/");
  writeFileSync(jsonPath, `${JSON.stringify(file, null, 2)}\n`);
  writeFileSync(mdPath, renderReport(file, relJson, date));

  const counts = countActions(file.actions);
  console.log(
    `Wrote ${relJson} and ${relative(process.cwd(), mdPath).replace(/\\/g, "/")}: ${counts.fix} fix, ${counts.merge} merge, ${counts.retire} retire, ${counts.keep} keep, ${file.skipped.length} skipped.`,
  );
  console.log(`Review the report, then: pnpm curate --apply ${relJson} [--dry-run]`);
}

async function runApply(path: string, dryRun: boolean): Promise<void> {
  const parsed = curationFileSchema.safeParse(readJson(path));
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`${path} is not a valid curation file:\n${issues.join("\n")}`);
  }
  const file: CurationFile = parsed.data;
  const hasDb = Boolean(process.env.DATABASE_URL);
  if (!hasDb && !dryRun) throw new Error("DATABASE_URL is not set: --apply needs the database (or add --dry-run).");

  let snapshot: SnapshotCard[];
  if (hasDb) {
    const lessonIds = [...new Set(file.actions.map((a) => a.lessonId))];
    const cardIds = [
      ...new Set(file.actions.flatMap((a) => (a.action === "merge" ? [a.cardId, a.keepCardId] : [a.cardId]))),
    ];
    snapshot = await loadApplySnapshot(getDb(), lessonIds, cardIds);
  } else {
    // Offline dry run: assume every card exists as recorded; hash collisions against the DB are not checked.
    log("DATABASE_URL not set: offline dry run; DB state (existence, status, prompt-hash collisions) is not checked.");
    const ids = new Map<number, number>();
    for (const a of file.actions) {
      ids.set(a.cardId, a.lessonId);
      if (a.action === "merge") ids.set(a.keepCardId, a.lessonId);
    }
    snapshot = [...ids].map(([id, lessonId]) => ({ id, lessonId, promptHash: `offline-${id}`, status: "active" }));
  }

  const plan = planApply(file, snapshot);
  for (const w of plan.warnings) log(`warning: ${w}`);
  for (const op of plan.ops) {
    const detail = op.kind === "fix" ? `fix -> ${op.columns.type}: ${op.columns.prompt}` : op.kind === "retire" ? `retire (${op.via})` : "keep";
    log(`  card ${op.cardId}: ${detail}`);
  }
  if (dryRun) {
    console.log(`Dry run, nothing written. Would apply: ${summarizeApply(plan)}.`);
    return;
  }
  await applyCurationPlan(getDb(), plan);
  console.log(`Applied ${path}: ${summarizeApply(plan)}.`);
}

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), {
    string: ["limit", "reviewer", "apply", "from-file"],
    boolean: ["mock", "dry-run", "help"],
  });
  if (args.flags.help) {
    console.log(USAGE);
    return;
  }
  if (args.positionals.length > 0) throw new Error(`unexpected argument "${args.positionals[0]}"\n${USAGE}`);
  loadEnv();
  const apply = args.strings.apply;
  if (apply) {
    for (const flag of ["limit", "reviewer", "from-file"] as const) {
      if (args.strings[flag] !== undefined) throw new Error(`--${flag} does not combine with --apply\n${USAGE}`);
    }
    await runApply(apply, args.flags["dry-run"]);
    return;
  }
  if (args.flags["dry-run"]) throw new Error(`--dry-run only applies to --apply (curation never writes to the DB)\n${USAGE}`);
  await runCurate(args);
});
