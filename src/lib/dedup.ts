import { createHash } from "node:crypto";

// Server/CLI only (node:crypto). Pure helpers shared by the seed loader and the M2 pipeline.

export function normalizePrompt(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function promptHash(prompt: string): string {
  return createHash("sha256").update(normalizePrompt(prompt)).digest("hex");
}

function tokens(text: string): Set<string> {
  const normalized = normalizePrompt(text);
  return new Set(normalized ? normalized.split(" ") : []);
}

export function tokenJaccard(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 && tb.size === 0) return 1;
  let intersection = 0;
  for (const t of ta) if (tb.has(t)) intersection++;
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export type PromptItem = { id: string; prompt: string };

export type NearDuplicatePair = { a: string; b: string; similarity: number };

export function findNearDuplicates(items: PromptItem[], threshold = 0.8): NearDuplicatePair[] {
  const pairs: NearDuplicatePair[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const similarity = tokenJaccard(items[i].prompt, items[j].prompt);
      if (similarity >= threshold) pairs.push({ a: items[i].id, b: items[j].id, similarity });
    }
  }
  return pairs;
}

export type DedupeResult<T extends PromptItem> = {
  kept: T[];
  dropped: { item: T; reason: string; against: string }[];
};

/**
 * Drops candidates that duplicate an existing prompt (exact hash or Jaccard >= threshold)
 * or an earlier candidate. Earlier candidates win, so callers order by model precedence.
 */
export function dedupeAgainst<T extends PromptItem>(
  candidates: T[],
  existing: PromptItem[],
  threshold = 0.8,
): DedupeResult<T> {
  const kept: T[] = [];
  const dropped: DedupeResult<T>["dropped"] = [];
  const existingHashes = new Map<string, string>();
  for (const e of existing) existingHashes.set(promptHash(e.prompt), e.id);

  for (const candidate of candidates) {
    const hash = promptHash(candidate.prompt);
    const exactExisting = existingHashes.get(hash);
    if (exactExisting !== undefined) {
      dropped.push({ item: candidate, reason: "exact duplicate of existing", against: exactExisting });
      continue;
    }
    const nearExisting = existing.find((e) => tokenJaccard(e.prompt, candidate.prompt) >= threshold);
    if (nearExisting) {
      dropped.push({ item: candidate, reason: "near duplicate of existing", against: nearExisting.id });
      continue;
    }
    const exactKept = kept.find((k) => promptHash(k.prompt) === hash);
    if (exactKept) {
      dropped.push({ item: candidate, reason: "exact duplicate of candidate", against: exactKept.id });
      continue;
    }
    const nearKept = kept.find((k) => tokenJaccard(k.prompt, candidate.prompt) >= threshold);
    if (nearKept) {
      dropped.push({ item: candidate, reason: "near duplicate of candidate", against: nearKept.id });
      continue;
    }
    kept.push(candidate);
  }
  return { kept, dropped };
}
