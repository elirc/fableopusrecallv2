import { MODEL_KEYS, REVIEWER_KEYS, getProvider, type ReviewerKey } from "@/lib/llm/providers";
import { parseArgs, parseList } from "./lib/args";
import { log, makeContext, requireString, runMain } from "./lib/cli";
import { formatSummary, loadSpec, runLessonPipeline, selectLessons } from "./lib/pipeline";

const USAGE =
  "usage: pnpm pipeline --spec <content/specs/x.json> [--lesson <slug>] [--models opus,gemini] [--reviewer fable|opus] [--mock] [--dry-run]";

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), {
    string: ["spec", "lesson", "models", "reviewer"],
    boolean: ["mock", "dry-run"],
  });
  const spec = loadSpec(requireString(args.strings.spec, "spec", USAGE));
  const lessons = selectLessons(spec, args.strings.lesson);
  const models = parseList(args.strings.models, MODEL_KEYS, MODEL_KEYS);
  const [reviewer] = parseList<ReviewerKey>(args.strings.reviewer, REVIEWER_KEYS, ["fable"]);
  const dryRun = args.flags["dry-run"];
  const ctx = makeContext({ mock: args.flags.mock });
  // Fail before spending tokens if the final stage cannot run.
  if (!dryRun && !ctx.store) throw new Error("DATABASE_URL is not set; pass --dry-run to run without a database.");

  const provider = getProvider(ctx.mock, log);
  log(`Pipeline: ${lessons.length} lesson(s) from ${spec.track.slug}; models ${models.join(",")}; reviewer ${reviewer}; provider ${provider.name}${dryRun ? "; dry run" : ""}`);
  for (const lessonSpec of lessons) {
    const summary = await runLessonPipeline(ctx, spec, lessonSpec, { models, reviewer, provider, dryRun });
    console.log(`\n${formatSummary(summary)}`);
  }
});
