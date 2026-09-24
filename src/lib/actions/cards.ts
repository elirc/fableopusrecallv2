"use server";

import { and, eq, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { cardFlags, cards, cardStates, cardStatusEnum, reviewLogs, type Card } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { CLOZE_LANGUAGES, cardSchema, toCardRow, type CardInput } from "@/lib/cards/schema";
import { emptyStateRow } from "@/lib/fsrs";

export type ActionResult = { ok: true } | { ok: false; error: string };

const id = z.number().int().positive();

const updateInput = z
  .object({
    cardId: id,
    prompt: z.string().max(10_000).optional(),
    answer: z.string().max(10_000).optional(),
    explanation: z.string().max(10_000).optional(),
    choices: z.array(z.string().max(2_000)).max(10).optional(),
    answerIndex: z.number().int().optional(),
    code: z.string().max(20_000).optional(),
    language: z.enum(CLOZE_LANGUAGES).optional(),
    tags: z.array(z.string().max(100)).max(50).optional(),
    difficulty: z.number().int().optional(),
  })
  .strict();

export type UpdateCardInput = z.input<typeof updateInput>;

function issuesToMessage(error: z.ZodError): string {
  return error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
}

/** Rebuilds the authoring shape (what the seed files use) from a stored row, overlaid with the edit. */
function mergeForValidation(existing: Card, patch: z.infer<typeof updateInput>): Record<string, unknown> {
  const base = {
    type: existing.type,
    prompt: patch.prompt ?? existing.prompt,
    explanation: patch.explanation ?? existing.explanation,
    tags: patch.tags ?? existing.tags,
    difficulty: patch.difficulty ?? existing.difficulty,
    generatorModel: existing.generatorModel,
    reviewerModel: existing.reviewerModel ?? undefined,
    reviewScore: existing.reviewScore ?? undefined,
  };
  switch (existing.type) {
    case "basic":
      return { ...base, answer: patch.answer ?? existing.answer };
    case "mcq":
      return {
        ...base,
        choices: patch.choices ?? existing.payload.choices ?? [],
        answerIndex: patch.answerIndex ?? existing.payload.answerIndex ?? -1,
      };
    case "cloze":
      return {
        ...base,
        answer: patch.answer ?? existing.answer,
        code: patch.code ?? existing.payload.code ?? "",
        language: patch.language ?? existing.payload.language,
      };
  }
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
    if (typeof e === "object" && "code" in e && (e as { code: unknown }).code === "23505") return true;
    e = typeof e === "object" && "cause" in e ? (e as { cause: unknown }).cause : null;
  }
  return false;
}

const DUPLICATE_MESSAGE = "Another card in this lesson already has this prompt. Reword it so the two can be told apart.";

/**
 * Edits card content in place. Scheduling (`card_states`) and history are untouched, so an
 * edit never resets progress; use `resetCardProgress` when the edit changes what is being asked.
 */
export async function updateCard(input: UpdateCardInput): Promise<ActionResult> {
  await assertAuthenticated();
  const parsedInput = updateInput.safeParse(input);
  if (!parsedInput.success) return { ok: false, error: issuesToMessage(parsedInput.error) };
  const patch = parsedInput.data;

  const db = getDb();
  const [existing] = await db.select().from(cards).where(eq(cards.id, patch.cardId));
  if (!existing) return { ok: false, error: `Card ${patch.cardId} not found` };

  const parsed = cardSchema.safeParse(mergeForValidation(existing, patch));
  if (!parsed.success) return { ok: false, error: issuesToMessage(parsed.error) };
  const card: CardInput = parsed.data;
  const row = toCardRow(card, existing.lessonId);

  const [clash] = await db
    .select({ id: cards.id })
    .from(cards)
    .where(and(eq(cards.lessonId, existing.lessonId), eq(cards.promptHash, row.promptHash), ne(cards.id, existing.id)))
    .limit(1);
  if (clash) return { ok: false, error: `${DUPLICATE_MESSAGE} (card #${clash.id})` };

  try {
    await db
      .update(cards)
      .set({
        prompt: row.prompt,
        answer: row.answer,
        explanation: row.explanation,
        payload: row.payload,
        tags: row.tags,
        difficulty: row.difficulty,
        promptHash: row.promptHash,
        updatedAt: new Date(),
      })
      .where(eq(cards.id, existing.id));
  } catch (err) {
    // Race with a concurrent edit: the unique index is the source of truth.
    if (isUniqueViolation(err)) return { ok: false, error: DUPLICATE_MESSAGE };
    throw err;
  }

  revalidatePath("/cards");
  revalidatePath(`/cards/${existing.id}`);
  return { ok: true };
}

const statusInput = z.object({ cardId: id, status: z.enum(cardStatusEnum.enumValues) });

export async function setCardStatus(cardId: number, status: Card["status"]): Promise<ActionResult> {
  await assertAuthenticated();
  const parsed = statusInput.safeParse({ cardId, status });
  if (!parsed.success) return { ok: false, error: issuesToMessage(parsed.error) };

  const db = getDb();
  const updated = await db
    .update(cards)
    .set({ status: parsed.data.status, updatedAt: new Date() })
    .where(eq(cards.id, parsed.data.cardId))
    .returning({ id: cards.id });
  if (updated.length === 0) return { ok: false, error: `Card ${parsed.data.cardId} not found` };

  revalidatePath("/cards");
  revalidatePath(`/cards/${parsed.data.cardId}`);
  return { ok: true };
}

export async function resolveFlag(flagId: number): Promise<ActionResult> {
  await assertAuthenticated();
  const parsed = id.safeParse(flagId);
  if (!parsed.success) return { ok: false, error: issuesToMessage(parsed.error) };

  const db = getDb();
  const [flag] = await db
    .update(cardFlags)
    .set({ resolvedAt: new Date() })
    .where(and(eq(cardFlags.id, parsed.data), isNull(cardFlags.resolvedAt)))
    .returning({ cardId: cardFlags.cardId });
  if (!flag) return { ok: false, error: "Flag not found or already resolved" };

  revalidatePath("/cards");
  revalidatePath(`/cards/${flag.cardId}`);
  return { ok: true };
}

/**
 * Puts the card back to "never seen": a fresh ts-fsrs empty state and no review logs.
 * XP already earned from those reviews stays in `user_stats` (it was earned).
 */
export async function resetCardProgress(cardId: number): Promise<ActionResult> {
  await assertAuthenticated();
  const parsed = id.safeParse(cardId);
  if (!parsed.success) return { ok: false, error: issuesToMessage(parsed.error) };

  const db = getDb();
  const [exists] = await db.select({ id: cards.id }).from(cards).where(eq(cards.id, parsed.data));
  if (!exists) return { ok: false, error: `Card ${parsed.data} not found` };

  const fresh = emptyStateRow(parsed.data, new Date());
  await db.batch([
    db
      .insert(cardStates)
      .values(fresh)
      .onConflictDoUpdate({ target: cardStates.cardId, set: fresh }),
    db.delete(reviewLogs).where(eq(reviewLogs.cardId, parsed.data)),
  ]);

  revalidatePath("/cards");
  revalidatePath(`/cards/${parsed.data}`);
  return { ok: true };
}
