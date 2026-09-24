import { parseArgs } from "./lib/args";
import { makeContext, requireString, runMain } from "./lib/cli";
import { formatSummary, runLoad } from "./lib/pipeline";

const USAGE = "usage: pnpm load --lesson <slug> [--dry-run] [--mock]";

runMain(async () => {
  const args = parseArgs(process.argv.slice(2), { string: ["lesson"], boolean: ["dry-run", "mock"] });
  const lesson = requireString(args.strings.lesson, "lesson", USAGE);
  const dryRun = args.flags["dry-run"];
  const ctx = makeContext({ mock: args.flags.mock });
  if (!dryRun && !ctx.store) throw new Error("DATABASE_URL is not set; pass --dry-run to preview without a database.");
  console.log(formatSummary(await runLoad(ctx, lesson, dryRun)));
});
