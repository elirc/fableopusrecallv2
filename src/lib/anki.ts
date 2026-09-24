// Anki plain-text export (pure; no DB or node imports).
//
// Output follows Anki's "Notes in Plain Text" import format: a few `#key:value`
// header lines, then one note per line with tab-separated fields (front, back, tags).
// Fields are HTML (`#html:true`), so all card text is HTML-escaped and newlines become `<br>`.
//
// Import note: basic and MCQ rows map onto Anki's "Basic" note type. Cloze rows put the
// `{{c1::…}}` markup in the FRONT field; Anki only renders it when the row is imported
// into a "Cloze" note type (Text = field 1, Back Extra = field 2). Anki's importer
// uses one note type per import, so either import once as Cloze (non-cloze rows then
// fail with "no cloze"), or filter the file by tag/type and import in two passes.

import { BLANK } from "@/lib/cards/constants";

export type AnkiCardInput =
  | { type: "basic"; prompt: string; answer: string; explanation: string; tags: readonly string[] }
  | {
      type: "mcq";
      prompt: string;
      choices: readonly string[];
      answerIndex: number;
      explanation: string;
      tags: readonly string[];
    }
  | { type: "cloze"; prompt: string; code: string; answer: string; explanation: string; tags: readonly string[] };

/** Where the card lives; the slugs build the hierarchical `recall::track::module::lesson` tag. */
export type AnkiContext = { trackSlug: string; moduleSlug: string; lessonSlug: string };

export type AnkiRow = { front: string; back: string; tags: string };

export const ANKI_HEADER = ["#separator:tab", "#html:true", "#tags column:3"] as const;

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escaped plain text with line breaks rendered as `<br>`. */
function textToHtml(text: string): string {
  return escapeHtml(text).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");
}

function codeBlock(escapedCode: string): string {
  return `<pre><code>${escapedCode.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>")}</code></pre>`;
}

/**
 * Text inside `{{c1::…}}`. Anki treats `::` as the hint separator and `}}` as the end of
 * the deletion, so those sequences are neutralised with numeric entities (rendered identically).
 */
function clozeAnswer(part: string): string {
  return escapeHtml(part).replace(/::/g, ":&#58;").replace(/}}/g, "}&#125;");
}

/** Replaces the n-th `____` with `{{cn::<answer part n>}}` (parts from `answer.split(' | ')`). */
export function clozeCode(code: string, answer: string): string {
  const parts = answer.split(" | ");
  const segments = code.split(BLANK);
  let out = escapeHtml(segments[0]);
  for (let i = 1; i < segments.length; i++) {
    const part = parts[i - 1] ?? "";
    out += `{{c${i}::${clozeAnswer(part)}}}` + escapeHtml(segments[i]);
  }
  return out;
}

export function ankiTag(tag: string): string {
  return tag.trim().replace(/\s+/g, "_");
}

export function toAnkiRow(card: AnkiCardInput, ctx: AnkiContext): AnkiRow {
  const explanation = textToHtml(card.explanation);
  let front: string;
  let back: string;
  switch (card.type) {
    case "basic":
      front = textToHtml(card.prompt);
      back = `${textToHtml(card.answer)}<hr>${explanation}`;
      break;
    case "mcq": {
      const choices = card.choices.map((c, i) => `${LETTERS[i]}. ${textToHtml(c)}`).join("<br>");
      front = `${textToHtml(card.prompt)}<br><br>${choices}`;
      const letter = LETTERS[card.answerIndex];
      back = `Answer: ${letter} — ${textToHtml(card.choices[card.answerIndex] ?? "")}<hr>${explanation}`;
      break;
    }
    case "cloze":
      front = `${textToHtml(card.prompt)}${codeBlock(clozeCode(card.code, card.answer))}`;
      back = explanation;
      break;
  }
  const hierarchy = ["recall", ctx.trackSlug, ctx.moduleSlug, ctx.lessonSlug].map(ankiTag).join("::");
  const tags = [...card.tags.map(ankiTag).filter(Boolean), hierarchy];
  return { front, back, tags: [...new Set(tags)].join(" ") };
}

/**
 * One field of a tab-separated line. Newlines become `<br>`; a field that still contains a
 * tab or a double quote is wrapped in quotes with internal quotes doubled.
 */
export function escapeField(value: string): string {
  const v = value.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");
  return /[\t"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Full import file: 3 header lines + one line per row, LF line endings, trailing newline. */
export function formatAnkiFile(rows: readonly AnkiRow[]): string {
  const lines = [
    ...ANKI_HEADER,
    ...rows.map((r) => [r.front, r.back, r.tags].map(escapeField).join("\t")),
  ];
  return lines.join("\n") + "\n";
}
