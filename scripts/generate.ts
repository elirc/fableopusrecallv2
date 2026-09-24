import { MODEL_KEYS, getProvider } from "@/lib/llm/providers";
import { parseArgs, parseList } from "./lib/args";
import { log, makeContext, requireString, runMain } from "./lib/cli";
import { loadSpec, runGenerate, selectLessons } from "./lib/pipeline";

const USAGE = "usage: pnpm generate --spec <content/specs/x.json> [--lesson <slug>] [--models opus,gemini] [--mock]";

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { string: ["spec", "lesson", "models"], boolean: ["mock"] });
  const spec = loadSpec(requireString(args.strings.spec, "spec", USAGE));
  const models = parseList(args.strings.models, MODEL_KEYS, MODEL_KEYS);
  const ctx = makeContext({ mock: args.flags.mock });
  const provider = getProvider(ctx.mock, log);
  for (const lessonSpec of selectLessons(spec, args.strings.lesson)) {
    await runGenerate(ctx, spec, lessonSpec, models, provider);
  }
});
