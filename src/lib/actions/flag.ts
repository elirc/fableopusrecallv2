"use server";

import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { cardFlags, cards, flagReasonEnum, type FlagReason } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";

const flagInput = z.object({
  cardId: z.number().int().positive(),
  reason: z.enum(flagReasonEnum.enumValues),
  note: z.string().trim().max(2000).optional(),
});

export type FlagResult = { ok: true; alreadyFlagged: boolean };

export async function flagCard(cardId: number, reason: FlagReason, note?: string): Promise<FlagResult> {
  await assertAuthenticated();
  const input = flagInput.parse({ cardId, reason, note });
  const db = getDb();

  // One open flag per (card, reason). TODO(R1 index): the partial unique index
  // `card_flags(card_id, reason) WHERE resolved_at IS NULL` (migration 0001) makes the insert's
  // `onConflictDoNothing()` authoritative; until it is applied, this select-then-insert guard does
  // the job (with a tiny race between two concurrent submits, fine for a single-user app). Once the
  // migration is live everywhere the select can go.
  const [open] = await db
    .select({ id: cardFlags.id })
    .from(cardFlags)
    .where(and(eq(cardFlags.cardId, input.cardId), eq(cardFlags.reason, input.reason), isNull(cardFlags.resolvedAt)))
    .limit(1);
  const alreadyFlagged = open !== undefined;

  const insertFlag = db
    .insert(cardFlags)
    .values({ cardId: input.cardId, reason: input.reason, note: input.note || null })
    .onConflictDoNothing();
  // Only a "wrong" flag pulls the card out of rotation; other reasons are feedback for curation.
  const pullCard = db
    .update(cards)
    .set({ status: "flagged", updatedAt: new Date() })
    .where(and(eq(cards.id, input.cardId), eq(cards.status, "active")));

  if (input.reason === "wrong") {
    if (alreadyFlagged) await pullCard;
    else await db.batch([insertFlag, pullCard]);
  } else if (!alreadyFlagged) {
    await insertFlag;
  }
  return { ok: true, alreadyFlagged };
}
