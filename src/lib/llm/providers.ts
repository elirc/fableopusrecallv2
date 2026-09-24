import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ApiError as GeminiApiError, GoogleGenAI } from "@google/genai";
import { z } from "zod";
import {
  buildGenerationPrompt,
  buildCurationPrompt,
  buildReviewPrompt,
  difficultyCounts,
  typeCounts,
  withValidationFeedback,
  type CurationPromptItem,
  type Prompt,
} from "@/lib/llm/prompts";
import {
  curationBatchSchema,
  formatIssues,
  generatedBatchSchema,
  reviewBatchSchema,
  type GeneratedCard,
  type CurationVerdict,
  type GenerationSpec,
  type LessonSpec,
  type ReviewVerdict,
} from "@/lib/llm/schemas";

// Server/CLI only. Model calls for the M2 pipeline plus a deterministic mock provider.

export const OPUS_MODEL = "claude-opus-5";
export const FABLE_MODEL = "claude-fable-5-1";
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-pro";
const MAX_TOKENS = 16000;
const FALLBACK_BETA = "server-side-fallback-2026-06-01";

export const MODEL_KEYS = ["opus", "gemini"] as const;
export type ModelKey = (typeof MODEL_KEYS)[number];
export const REVIEWER_KEYS = ["fable", "opus"] as const;
export type ReviewerKey = (typeof REVIEWER_KEYS)[number];

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export type GenerateRequest = { spec: GenerationSpec; lessonSpec: LessonSpec; existingPrompts: string[] };
export type GenerateResult =
  | { ok: true; model: string; cards: GeneratedCard[]; attempts: number }
  | { ok: false; model: string; error: string; attempts: number };

export type ReviewRequest = { cards: GeneratedCard[]; reviewer: ReviewerKey; lessonTitle?: string };
export type ReviewResult =
  | { ok: true; model: string; verdicts: ReviewVerdict[]; attempts: number }
  | { ok: false; model: string; error: string; attempts: number };

export interface LlmProvider {
  name: string;
  generate(key: ModelKey, req: GenerateRequest): Promise<GenerateResult>;
  review(req: ReviewRequest): Promise<ReviewResult>;
}

export type Logger = (message: string) => void;
const defaultLog: Logger = (m) => console.error(m);

// ---------------------------------------------------------------------------
// Transport retries: 3 attempts with exponential backoff on 429 / 5xx / connection errors.

export function isRetryableError(err: unknown): boolean {
  if (err instanceof Anthropic.RateLimitError) return true;
  if (err instanceof Anthropic.InternalServerError) return true;
  if (err instanceof Anthropic.APIConnectionError) return true; // includes timeouts
  if (err instanceof GeminiApiError) return err.status === 429 || err.status >= 500;
  // fetch() network failures surface as TypeError("fetch failed") from undici.
  if (err instanceof TypeError && /fetch failed/i.test(err.message)) return true;
  return false;
}

export type BackoffOptions = {
  attempts?: number;
  baseMs?: number;
  label?: string;
  log?: Logger;
  sleep?: (ms: number) => Promise<void>;
};

export async function withBackoff<T>(fn: () => Promise<T>, opts: BackoffOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const baseMs = opts.baseMs ?? 2000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? defaultLog;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !isRetryableError(err)) throw err;
      const delay = baseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
      log(`${opts.label ?? "call"}: ${describeError(err)}; retrying in ${delay} ms (attempt ${attempt + 1}/${attempts})`);
      await sleep(delay);
    }
  }
}

export function describeError(err: unknown): string {
  if (err instanceof Anthropic.APIError) return `${err.constructor.name} ${err.status ?? ""} ${err.message}`.trim();
  if (err instanceof GeminiApiError) return `Gemini ApiError ${err.status} ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// Validation retry: one retry with the issues appended, then give up.

type Attempt<T> =
  | { kind: "ok"; value: T; model: string }
  | { kind: "invalid"; issues: string[]; model: string }
  | { kind: "failed"; error: string; model: string };

type Outcome<T> =
  | { ok: true; value: T; model: string; attempts: number }
  | { ok: false; error: string; model: string; attempts: number };

async function withValidationRetry<T>(
  prompt: Prompt,
  call: (p: Prompt) => Promise<Attempt<T>>,
  label: string,
  log: Logger,
): Promise<Outcome<T>> {
  const first = await call(prompt);
  if (first.kind === "ok") return { ok: true, value: first.value, model: first.model, attempts: 1 };
  if (first.kind === "failed") return { ok: false, error: first.error, model: first.model, attempts: 1 };

  log(`${label}: invalid output (${first.issues.length} issue(s)); retrying once with the issues appended`);
  const second = await call(withValidationFeedback(prompt, first.issues));
  if (second.kind === "ok") return { ok: true, value: second.value, model: second.model, attempts: 2 };
  const error =
    second.kind === "failed" ? second.error : `invalid output after retry: ${second.issues.slice(0, 5).join("; ")}`;
  log(`${label}: dropping batch (${error})`);
  return { ok: false, error, model: second.model, attempts: 2 };
}

function parseWith<S extends z.ZodType>(schema: S, text: string, model: string): Attempt<z.infer<S>> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { kind: "invalid", issues: [`response is not valid JSON: ${err instanceof Error ? err.message : String(err)}`], model };
  }
  const result = schema.safeParse(raw);
  if (!result.success) return { kind: "invalid", issues: formatIssues(result.error), model };
  return { kind: "ok", value: result.data, model };
}

// ---------------------------------------------------------------------------
// Anthropic

let anthropicClient: Anthropic | null = null;
function anthropic(): Anthropic {
  // SDK-level retries off: withBackoff owns retries so attempts do not multiply.
  anthropicClient ??= new Anthropic({ maxRetries: 0 });
  return anthropicClient;
}

function cachedSystem(system: string): Anthropic.TextBlockParam[] {
  return [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];
}

/** Opus generator: `messages.parse` with a Zod output format (adaptive thinking is the default). */
async function anthropicGenerateAttempt(prompt: Prompt, log: Logger): Promise<Attempt<GeneratedCard[]>> {
  try {
    const response = await withBackoff(
      () =>
        anthropic().messages.parse({
          model: OPUS_MODEL,
          max_tokens: MAX_TOKENS,
          system: cachedSystem(prompt.system),
          messages: [{ role: "user", content: prompt.user }],
          output_config: { format: zodOutputFormat(generatedBatchSchema) },
        }),
      { label: "opus generate", log },
    );
    if (response.stop_reason === "refusal") {
      return { kind: "failed", error: "model refused (stop_reason=refusal)", model: response.model };
    }
    if (!response.parsed_output) {
      return { kind: "invalid", issues: [`no structured output (stop_reason=${response.stop_reason})`], model: response.model };
    }
    return { kind: "ok", value: response.parsed_output.cards, model: response.model };
  } catch (err) {
    // The SDK's parse helper throws a plain AnthropicError (not an APIError) when the
    // text fails JSON.parse or the Zod schema; that is invalid output, not a transport failure.
    if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) {
      return { kind: "invalid", issues: err.message.split("\n").filter(Boolean).slice(0, 20), model: OPUS_MODEL };
    }
    return { kind: "failed", error: describeError(err), model: OPUS_MODEL };
  }
}

export async function anthropicGenerate(req: GenerateRequest, log: Logger = defaultLog): Promise<GenerateResult> {
  const prompt = buildGenerationPrompt(req.spec, req.lessonSpec, req.existingPrompts);
  const out = await withValidationRetry(prompt, (p) => anthropicGenerateAttempt(p, log), "opus generate", log);
  return out.ok
    ? { ok: true, model: out.model, cards: out.value, attempts: out.attempts }
    : { ok: false, model: out.model, error: out.error, attempts: out.attempts };
}

/** Fable reviewer with server-side fallback to Opus; the text block is parsed with Zod here. */
async function fableReviewAttempt(prompt: Prompt, log: Logger): Promise<Attempt<ReviewVerdict[]>> {
  try {
    const response = await withBackoff(
      () =>
        anthropic().beta.messages.create({
          model: FABLE_MODEL,
          max_tokens: MAX_TOKENS,
          betas: [FALLBACK_BETA],
          fallbacks: [{ model: OPUS_MODEL }],
          system: cachedSystem(prompt.system),
          messages: [{ role: "user", content: prompt.user }],
          output_config: { format: zodOutputFormat(reviewBatchSchema) },
        }),
      { label: "fable review", log },
    );
    // `response.model` is the model that produced the final answer (the fallback may have run).
    if (response.stop_reason === "refusal") {
      return { kind: "failed", error: "reviewer chain refused (stop_reason=refusal)", model: response.model };
    }
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    if (!text.trim()) {
      return { kind: "invalid", issues: [`empty response (stop_reason=${response.stop_reason})`], model: response.model };
    }
    const parsed = parseWith(reviewBatchSchema, text, response.model);
    return parsed.kind === "ok" ? { kind: "ok", value: parsed.value.verdicts, model: parsed.model } : parsed;
  } catch (err) {
    return { kind: "failed", error: describeError(err), model: FABLE_MODEL };
  }
}

/** `--reviewer opus`: plain `messages.parse` on claude-opus-5. */
async function opusReviewAttempt(prompt: Prompt, log: Logger): Promise<Attempt<ReviewVerdict[]>> {
  try {
    const response = await withBackoff(
      () =>
        anthropic().messages.parse({
          model: OPUS_MODEL,
          max_tokens: MAX_TOKENS,
          system: cachedSystem(prompt.system),
          messages: [{ role: "user", content: prompt.user }],
          output_config: { format: zodOutputFormat(reviewBatchSchema) },
        }),
      { label: "opus review", log },
    );
    if (response.stop_reason === "refusal") {
      return { kind: "failed", error: "reviewer refused (stop_reason=refusal)", model: response.model };
    }
    if (!response.parsed_output) {
      return { kind: "invalid", issues: [`no structured output (stop_reason=${response.stop_reason})`], model: response.model };
    }
    return { kind: "ok", value: response.parsed_output.verdicts, model: response.model };
  } catch (err) {
    if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) {
      return { kind: "invalid", issues: err.message.split("\n").filter(Boolean).slice(0, 20), model: OPUS_MODEL };
    }
    return { kind: "failed", error: describeError(err), model: OPUS_MODEL };
  }
}

export async function reviewCards(req: ReviewRequest, log: Logger = defaultLog): Promise<ReviewResult> {
  const prompt = buildReviewPrompt(req.cards, req.lessonTitle);
  const attempt = req.reviewer === "opus" ? opusReviewAttempt : fableReviewAttempt;
  const out = await withValidationRetry(prompt, (p) => attempt(p, log), `${req.reviewer} review`, log);
  return out.ok
    ? { ok: true, model: out.model, verdicts: out.value, attempts: out.attempts }
    : { ok: false, model: out.model, error: out.error, attempts: out.attempts };
}

// ---------------------------------------------------------------------------
// Gemini

const GEMINI_SCHEMA_KEYS = new Set([
  "$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items",
  "prefixItems", "minItems", "maxItems", "minimum", "maximum", "anyOf", "properties",
  "additionalProperties", "required", "propertyOrdering",
]);

/**
 * Zod -> JSON Schema -> the subset Gemini's `responseJsonSchema` accepts: drops `$schema`
 * and unsupported keywords (minLength, ...), maps `const` to a one-value `enum` and
 * `oneOf` to `anyOf`. Zod still validates the full contract afterwards.
 */
export function toGeminiSchema(schema: z.ZodType): unknown {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === "const") out.enum = [value];
      else if (key === "oneOf") out.anyOf = visit(value);
      else if (key === "properties" || key === "$defs") {
        out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, visit(v)]));
      } else if (GEMINI_SCHEMA_KEYS.has(key)) {
        if ((key === "minimum" || key === "maximum") && Math.abs(value as number) > Number.MAX_SAFE_INTEGER - 1) continue;
        out[key] = visit(value);
      }
    }
    return out;
  };
  return visit(z.toJSONSchema(schema));
}

let geminiClient: GoogleGenAI | null = null;
function gemini(): GoogleGenAI {
  geminiClient ??= new GoogleGenAI({ apiKey: process.env.GOOGLE_API_KEY });
  return geminiClient;
}

async function geminiGenerateAttempt(prompt: Prompt, log: Logger): Promise<Attempt<GeneratedCard[]>> {
  const model = geminiModel();
  try {
    const response = await withBackoff(
      () =>
        gemini().models.generateContent({
          model,
          contents: prompt.user,
          config: {
            systemInstruction: prompt.system,
            responseMimeType: "application/json",
            responseJsonSchema: toGeminiSchema(generatedBatchSchema),
          },
        }),
      { label: "gemini generate", log },
    );
    const effective = response.modelVersion ?? model;
    const blocked = response.promptFeedback?.blockReason;
    if (blocked) return { kind: "failed", error: `prompt blocked (${blocked})`, model: effective };
    const text = response.text;
    if (!text) {
      const reason = response.candidates?.[0]?.finishReason ?? "unknown";
      return { kind: "invalid", issues: [`empty response (finishReason=${reason})`], model: effective };
    }
    const parsed = parseWith(generatedBatchSchema, text, effective);
    return parsed.kind === "ok" ? { kind: "ok", value: parsed.value.cards, model: parsed.model } : parsed;
  } catch (err) {
    return { kind: "failed", error: describeError(err), model };
  }
}

export async function geminiGenerate(req: GenerateRequest, log: Logger = defaultLog): Promise<GenerateResult> {
  const prompt = buildGenerationPrompt(req.spec, req.lessonSpec, req.existingPrompts);
  const out = await withValidationRetry(prompt, (p) => geminiGenerateAttempt(p, log), "gemini generate", log);
  return out.ok
    ? { ok: true, model: out.model, cards: out.value, attempts: out.attempts }
    : { ok: false, model: out.model, error: out.error, attempts: out.attempts };
}

export function realProvider(log: Logger = defaultLog): LlmProvider {
  return {
    name: "live",
    generate: (key, req) => (key === "opus" ? anthropicGenerate(req, log) : geminiGenerate(req, log)),
    review: (req) => reviewCards(req, log),
  };
}

// ---------------------------------------------------------------------------
// Mock provider: deterministic, schema-valid, no network. Enabled by --mock or RECALL_LLM_MOCK=1.

export function isMockEnabled(flag = false): boolean {
  return flag || process.env.RECALL_LLM_MOCK === "1";
}

const MOCK_QUESTIONS = [
  "which problem does it solve in production systems",
  "name one default behaviour newcomers usually overlook",
  "what failure mode appears under heavy concurrent load",
  "how would you verify it works from a terminal",
  "which security risk comes with misconfiguring it",
  "what trade-off does it make against simplicity",
  "when should a team deliberately avoid using it",
  "which metric reveals that it is misbehaving",
  "what changed about it in recent major releases",
  "how does it interact with caching layers",
  "which log line hints at a related bug",
  "what is the smallest correct example",
  "how do you roll back a mistaken change safely",
  "which assumption breaks across multiple regions",
  "what do code reviewers most often flag here",
  "how would you explain it to a junior colleague",
  "which test layer should cover this behaviour",
  "what is the cost of getting it wrong in billing",
  "which configuration flag toggles its strict variant",
  "how does retry logic change its guarantees",
  "what documentation section defines the exact semantics",
  "which browser or runtime quirk affects it",
  "what does an attacker gain from abusing it",
  "how do you measure its latency impact",
  "which alternative design replaces it entirely",
  "what edge case involves empty input",
  "how does it behave during a deploy",
  "which error message indicates misuse",
  "what ordering guarantee does it provide",
  "how do timeouts interact with it",
];

function expand<K extends string>(counts: Record<K, number>): K[] {
  return (Object.keys(counts) as K[]).flatMap((k) => Array.from({ length: counts[k] }, () => k));
}

function mockCard(
  type: "basic" | "mcq" | "cloze",
  difficulty: number,
  prompt: string,
  i: number,
  tag: string,
): GeneratedCard {
  const base = {
    prompt,
    explanation: `Mock explanation ${i}: explains why, deterministically.`,
    tags: [tag, "mock"],
    difficulty,
  };
  if (type === "basic") return { type, ...base, answer: `Mock answer ${i}.` };
  if (type === "mcq") {
    return { type, ...base, choices: [`Choice A${i}`, `Choice B${i}`, `Choice C${i}`, `Choice D${i}`], answerIndex: i % 4 };
  }
  return { type, ...base, code: `const value${i} = ____;`, language: "js", answer: `${i}` };
}

/**
 * Opus-mock takes questions 0..n-1. Gemini-mock deliberately collides so dedup has work:
 * card 0 duplicates opus card 0 exactly, card 1 near-duplicates opus card 1, card 2 repeats
 * the first existing prompt (dropped against the DB/seed), the rest are unique.
 */
function mockGenerate(key: ModelKey, req: GenerateRequest): GenerateResult {
  const { lessonSpec } = req;
  const types = expand(typeCounts(lessonSpec.target, lessonSpec.typeMix));
  const diffs = expand(difficultyCounts(lessonSpec.target, lessonSpec.difficultyMix)).map(Number);
  const title = lessonSpec.lesson.title;
  const tag = lessonSpec.lesson.slug.split("-")[0];
  const cards: GeneratedCard[] = [];
  for (let i = 0; i < lessonSpec.target; i++) {
    let prompt: string;
    if (key === "opus") {
      prompt = `${title}: ${MOCK_QUESTIONS[i % MOCK_QUESTIONS.length]}?`;
    } else if (i === 0) {
      prompt = `${title}: ${MOCK_QUESTIONS[0]}?`;
    } else if (i === 1) {
      prompt = `${title} - ${MOCK_QUESTIONS[1]}, exactly?`;
    } else if (i === 2 && req.existingPrompts.length > 0) {
      prompt = req.existingPrompts[0];
    } else {
      prompt = `${title}: ${MOCK_QUESTIONS[(i + 15) % MOCK_QUESTIONS.length]}?`;
    }
    cards.push(mockCard(types[i] ?? "basic", diffs[i] ?? 1, prompt, i, tag));
  }
  return { ok: true, model: `mock-${key}`, cards, attempts: 1 };
}

/**
 * Fixed score pattern by position (i % 6) that exercises every threshold:
 * 0 -> 5 active; 1 -> 4 active; 2 -> 3 needs-polish; 3 -> overall 4 but clarity 2 (min rule -> 2, rejected);
 * 4 -> 5 with a valid rewrite; 5 -> 4 with an invalid rewrite (falls back to the original).
 */
function mockReview(req: ReviewRequest): ReviewResult {
  const verdicts: ReviewVerdict[] = req.cards.map((card, index) => {
    const distractors = (s: number) => (card.type === "mcq" ? s : null);
    switch (index % 6) {
      case 0:
        return { index, correctness: 5, clarity: 5, distractors: distractors(5), overall: 5, notes: "Accurate and clear." };
      case 1:
        return { index, correctness: 4, clarity: 5, distractors: distractors(4), overall: 4, notes: "Good; minor wording." };
      case 2:
        return { index, correctness: 4, clarity: 3, distractors: distractors(4), overall: 3, notes: "Wordy; needs polish." };
      case 3:
        return { index, correctness: 4, clarity: 2, distractors: distractors(4), overall: 4, notes: "Ambiguous prompt." };
      case 4:
        return {
          index,
          correctness: 5,
          clarity: 5,
          distractors: distractors(5),
          overall: 5,
          notes: "Rewritten for precision.",
          rewritten: { ...card, prompt: `${card.prompt} (be precise)` },
        };
      default:
        return {
          index,
          correctness: 4,
          clarity: 4,
          distractors: distractors(4),
          overall: 4,
          notes: "Attempted rewrite (invalid on purpose).",
          rewritten: {
            type: "cloze",
            prompt: card.prompt,
            explanation: card.explanation,
            tags: card.tags,
            difficulty: card.difficulty,
            code: "const a = ____; const b = ____;",
            language: "js",
            answer: "1",
          },
        };
    }
  });
  return { ok: true, model: req.reviewer === "opus" ? "mock-opus-reviewer" : "mock-fable", verdicts, attempts: 1 };
}

export const mockProvider: LlmProvider = {
  name: "mock",
  generate: async (key, req) => mockGenerate(key, req),
  review: async (req) => mockReview(req),
};

export function getProvider(mock: boolean, log: Logger = defaultLog): LlmProvider {
  return isMockEnabled(mock) ? mockProvider : realProvider(log);
}

// ---------------------------------------------------------------------------
// Curator (`pnpm curate`, docs/PLAN-M2-M4.md §M3): same reviewer models, fallback, backoff
// and validation retry as `reviewCards`, with the curation verdict schema.

export type CurateRequest = { items: CurationPromptItem[]; reviewer: ReviewerKey };
export type CurateResult =
  | { ok: true; model: string; verdicts: CurationVerdict[]; attempts: number }
  | { ok: false; model: string; error: string; attempts: number };

export interface CurationProvider {
  name: string;
  curate(req: CurateRequest): Promise<CurateResult>;
}

async function fableCurateAttempt(prompt: Prompt, log: Logger): Promise<Attempt<CurationVerdict[]>> {
  try {
    const response = await withBackoff(
      () =>
        anthropic().beta.messages.create({
          model: FABLE_MODEL,
          max_tokens: MAX_TOKENS,
          betas: [FALLBACK_BETA],
          fallbacks: [{ model: OPUS_MODEL }],
          system: cachedSystem(prompt.system),
          messages: [{ role: "user", content: prompt.user }],
          output_config: { format: zodOutputFormat(curationBatchSchema) },
        }),
      { label: "fable curate", log },
    );
    if (response.stop_reason === "refusal") {
      return { kind: "failed", error: "curator chain refused (stop_reason=refusal)", model: response.model };
    }
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    if (!text.trim()) {
      return { kind: "invalid", issues: [`empty response (stop_reason=${response.stop_reason})`], model: response.model };
    }
    const parsed = parseWith(curationBatchSchema, text, response.model);
    return parsed.kind === "ok" ? { kind: "ok", value: parsed.value.verdicts, model: parsed.model } : parsed;
  } catch (err) {
    return { kind: "failed", error: describeError(err), model: FABLE_MODEL };
  }
}

async function opusCurateAttempt(prompt: Prompt, log: Logger): Promise<Attempt<CurationVerdict[]>> {
  try {
    const response = await withBackoff(
      () =>
        anthropic().messages.parse({
          model: OPUS_MODEL,
          max_tokens: MAX_TOKENS,
          system: cachedSystem(prompt.system),
          messages: [{ role: "user", content: prompt.user }],
          output_config: { format: zodOutputFormat(curationBatchSchema) },
        }),
      { label: "opus curate", log },
    );
    if (response.stop_reason === "refusal") {
      return { kind: "failed", error: "curator refused (stop_reason=refusal)", model: response.model };
    }
    if (!response.parsed_output) {
      return { kind: "invalid", issues: [`no structured output (stop_reason=${response.stop_reason})`], model: response.model };
    }
    return { kind: "ok", value: response.parsed_output.verdicts, model: response.model };
  } catch (err) {
    if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) {
      return { kind: "invalid", issues: err.message.split("\n").filter(Boolean).slice(0, 20), model: OPUS_MODEL };
    }
    return { kind: "failed", error: describeError(err), model: OPUS_MODEL };
  }
}

export async function curateCards(req: CurateRequest, log: Logger = defaultLog): Promise<CurateResult> {
  const prompt = buildCurationPrompt(req.items);
  const attempt = req.reviewer === "opus" ? opusCurateAttempt : fableCurateAttempt;
  const out = await withValidationRetry(prompt, (p) => attempt(p, log), `${req.reviewer} curate`, log);
  return out.ok
    ? { ok: true, model: out.model, verdicts: out.value, attempts: out.attempts }
    : { ok: false, model: out.model, error: out.error, attempts: out.attempts };
}

/**
 * Mock curator, fixed pattern by position (i % 5) exercising every path:
 * 0 -> keep; 1 -> valid fix; 2 -> retire; 3 -> merge into the first sibling (keep if none);
 * 4 -> invalid fix (cloze with 2 blanks, 1 answer), which planning downgrades to keep.
 */
function mockCurate(req: CurateRequest): CurateResult {
  const verdicts: CurationVerdict[] = req.items.map((item, index) => {
    const base = { index, keepCardId: null };
    switch (index % 5) {
      case 0:
        return { ...base, action: "keep", rationale: "Correct and clear; the learner finds it hard." };
      case 1:
        return {
          ...base,
          action: "fix",
          rationale: "Prompt was ambiguous; sharpened it.",
          card: { ...item.card, prompt: `${item.card.prompt} (be precise)` },
        };
      case 2:
        return { ...base, action: "retire", rationale: "Trivia outside the lesson scope." };
      case 3: {
        const sibling = item.siblings[0];
        return sibling
          ? { ...base, action: "merge", keepCardId: sibling.id, rationale: `Duplicates sibling #${sibling.id}.` }
          : { ...base, action: "keep", rationale: "No sibling to merge into; keeping." };
      }
      default:
        return {
          ...base,
          action: "fix",
          rationale: "Attempted fix (invalid on purpose).",
          card: {
            type: "cloze",
            prompt: item.card.prompt,
            explanation: item.card.explanation,
            tags: item.card.tags,
            difficulty: item.card.difficulty,
            code: "const a = ____; const b = ____;",
            language: "js",
            answer: "1",
          },
        };
    }
  });
  return { ok: true, model: req.reviewer === "opus" ? "mock-opus-curator" : "mock-fable-curator", verdicts, attempts: 1 };
}

export const mockCurationProvider: CurationProvider = { name: "mock", curate: async (req) => mockCurate(req) };

export function getCurationProvider(mock: boolean, log: Logger = defaultLog): CurationProvider {
  return isMockEnabled(mock) ? mockCurationProvider : { name: "live", curate: (req) => curateCards(req, log) };
}
