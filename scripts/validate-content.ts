import { cardHashInput } from "@/lib/cards/schema";
import { promptHash } from "@/lib/dedup";
import { answerIndexHistogram, formatHistogram, lintSeedFile, LONG_ANSWER_RATIO, loadSeedFiles, printErrors } from "./lib/content";

// Validates every content/seed/*.json against the Zod contract. No database needed.
// Errors (schema, duplicate prompts) exit 1; lint findings (O10 MCQ cues) are warnings only.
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

// MCQ answer-position histogram per lesson, then the long-correct-choice warnings.
const total: [number, number, number, number] = [0, 0, 0, 0];
const histRows: [string, string][] = [];
for (const { file, data } of ok) {
  const counts = answerIndexHistogram(data.cards);
  const n = counts.reduce((a, b) => a + b, 0);
  if (n === 0) continue;
  counts.forEach((c, i) => (total[i] += c));
  histRows.push([file, `${formatHistogram(counts)}  (${n} mcq)`]);
}
if (histRows.length > 0) {
  console.log("MCQ answer-index histogram per lesson:");
  histRows.push(["all lessons", `${formatHistogram(total)}  (${total.reduce((a, b) => a + b, 0)} mcq)`]);
  const width = Math.max(...histRows.map(([label]) => label.length));
  console.log(histRows.map(([label, hist]) => `  ${label.padEnd(width)}  ${hist}`).join("\n") + "\n");
}

const warnings = ok.flatMap(({ file, data }) => lintSeedFile(file, data));
if (warnings.length > 0) {
  console.warn(`${warnings.length} warning(s): correct MCQ choice > ${LONG_ANSWER_RATIO}x the median choice length (length cue):`);
  for (const w of warnings) console.warn(`  ! ${w.file} #${w.index}: ${w.message}: "${w.prompt}"`);
  console.warn("");
}

const cardCount = ok.reduce((n, f) => n + f.data.cards.length, 0);
console.log(`${ok.length} seed file(s) valid, ${cardCount} cards${warnings.length > 0 ? `, ${warnings.length} lint warning(s)` : ""}.`);
