import { cardHashInput } from "@/lib/cards/schema";
import { promptHash } from "@/lib/dedup";
import { loadSeedFiles, printErrors } from "./lib/content";

// Validates every content/seed/*.json against the Zod contract. No database needed.
const { ok, errors } = loadSeedFiles();

for (const { file, data } of ok) {
  const seen = new Map<string, string>();
  for (const card of data.cards) {
    const hash = promptHash(cardHashInput(card));
    const prev = seen.get(hash);
    if (prev) errors.push({ file, issues: [`duplicate prompt: "${card.prompt}" collides with "${prev}"`] });
    seen.set(hash, card.prompt);
  }
}

if (errors.length > 0) {
  console.error(`${errors.length} invalid seed file(s):`);
  printErrors(errors);
  process.exit(1);
}

const cardCount = ok.reduce((n, f) => n + f.data.cards.length, 0);
console.log(`${ok.length} seed file(s) valid, ${cardCount} cards.`);
