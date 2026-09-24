import { MODEL_KEYS } from "@/lib/llm/providers";
import { parseArgs, parseList } from "./lib/args";
import { makeContext, requireString, runMain } from "./lib/cli";
import { runDedup } from "./lib/pipeline";

const USAGE = "usage: pnpm dedup --lesson <slug> [--models opus,gemini] [--mock]";

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { string: ["lesson", "models"], boolean: ["mock"] });
  const lesson = requireString(args.strings.lesson, "lesson", USAGE);
  const models = parseList(args.strings.models, MODEL_KEYS, MODEL_KEYS);
  await runDedup(makeContext({ mock: args.flags.mock }), lesson, models);
});
