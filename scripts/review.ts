import { REVIEWER_KEYS, getProvider, type ReviewerKey } from "@/lib/llm/providers";
import { parseArgs, parseList } from "./lib/args";
import { log, makeContext, requireString, runMain } from "./lib/cli";
import { runReview } from "./lib/pipeline";

const USAGE = "usage: pnpm review --lesson <slug> [--reviewer fable|opus] [--mock]";

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { string: ["lesson", "reviewer"], boolean: ["mock"] });
  const lesson = requireString(args.strings.lesson, "lesson", USAGE);
  const [reviewer] = parseList<ReviewerKey>(args.strings.reviewer, REVIEWER_KEYS, ["fable"]);
  const ctx = makeContext({ mock: args.flags.mock });
  await runReview(ctx, lesson, reviewer, getProvider(ctx.mock, log));
});
