import { getDb } from "@/db";
import { isMockEnabled } from "@/lib/llm/providers";
import { drizzleStore } from "./content";
import { loadEnv } from "./env";
import { artefactRoot, type StageContext } from "./pipeline";

// Shared setup for the M2 pipeline CLIs.

export function log(message: string): void {
  console.error(message);
}

/**
 * Builds the stage context. The database is used only when DATABASE_URL is set; without it
 * existing prompts come from content/seed and `load` requires --dry-run.
 */
export function makeContext(opts: { mock: boolean }): StageContext {
  loadEnv();
  const mock = isMockEnabled(opts.mock);
  const hasDb = Boolean(process.env.DATABASE_URL);
  if (!hasDb) log("DATABASE_URL not set: existing prompts come from content/seed only.");
  if (mock) log(`Mock LLM provider: artefacts go to ${artefactRoot(true)} (gitignored).`);
  return { root: artefactRoot(mock), mock, log, store: hasDb ? drizzleStore(getDb()) : null };
}

export function requireString(value: string | undefined, flag: string, usage: string): string {
  if (!value) {
    console.error(`missing --${flag}\n${usage}`);
    process.exit(2);
  }
  return value;
}

export function runMain(main: () => Promise<void>): void {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
