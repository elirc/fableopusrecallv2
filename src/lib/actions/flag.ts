"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { cardFlags, cards, flagReasonEnum, type FlagReason } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";

const flagInput = z.object({
  cardId: z.number().int().positive(),
  reason: z.enum(flagReasonEnum.enumValues),
  note: z.string().trim().max(2000).optional(),
});

export async function flagCard(cardId: number, reason: FlagReason, note?: string): Promise<{ ok: true }> {
  await assertAuthenticated();
  const input = flagInput.parse({ cardId, reason, note });
  const db = getDb();
  const insertFlag = db.insert(cardFlags).values({ cardId: input.cardId, reason: input.reason, note: input.note || null });

  // Only a "wrong" flag pulls the card out of rotation; other reasons are feedback for curation.
  if (input.reason === "wrong") {
    await db.batch([
      insertFlag,
      db.update(cards).set({ status: "flagged", updatedAt: new Date() }).where(eq(cards.id, input.cardId)),
    ]);
  } else {
    await insertFlag;
  }
  return { ok: true };
}
