import { createElement, type ReactNode } from "react";

const CODE_CLASS = "rounded bg-zinc-800 px-1 py-px font-mono text-[0.9em] text-zinc-100";

/**
 * Renders `inline code` spans and nothing else: the text is split on backticks, odd segments
 * become `<code>` elements and everything stays a React text node. No HTML or Markdown parsing,
 * so card content (including LLM output) can never inject markup.
 *
 * An unmatched trailing backtick and an empty pair (``) are shown literally.
 */
export function renderInline(text: string): ReactNode[] {
  const parts = text.split("`");
  if (parts.length % 2 === 0) {
    // Odd number of backticks: the last one has no partner, so glue it back as plain text.
    const tail = parts.pop() ?? "";
    parts[parts.length - 1] += "`" + tail;
  }
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    if (i % 2 === 0) {
      if (part) out.push(part);
    } else if (part === "") {
      out.push("``");
    } else {
      // createElement rather than JSX: this module is also imported by the node-environment tests,
      // whose esbuild transform uses the classic JSX runtime.
      out.push(createElement("code", { key: i, className: CODE_CLASS }, part));
    }
  });
  return mergeText(out);
}

/** Adjacent strings (from literal backticks) are merged so callers get the fewest nodes. */
function mergeText(nodes: ReactNode[]): ReactNode[] {
  const merged: ReactNode[] = [];
  for (const node of nodes) {
    const last = merged[merged.length - 1];
    if (typeof node === "string" && typeof last === "string") merged[merged.length - 1] = last + node;
    else merged.push(node);
  }
  return merged;
}
