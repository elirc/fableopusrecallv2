"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { cards, flagReasonEnum, type FlagReason } from "@/db/schema";
import { assertAuthenticated } from "@/lib/actions/guard";
import { insertOpenFlag } from "@/lib/queries/flags";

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

  // One open flag per (card, reason), enforced by the partial unique index from migration 0001:
  // the insert returns no row when an open flag already exists (see `insertOpenFlag`).
  const insertFlag = insertOpenFlag(db, { cardId: input.cardId, reason: input.reason, note: input.note || null });

  if (input.reason === "wrong") {
    // Only a "wrong" flag pulls the card out of rotation; other reasons are feedback for curation.
    // Both statements run in one transaction; the update is a no-op for a card that is not active.
    const [inserted] = await db.batch([
      insertFlag,
      db
        .update(cards)
        .set({ status: "flagged", updatedAt: new Date() })
        .where(and(eq(cards.id, input.cardId), eq(cards.status, "active"))),
    ]);
    return { ok: true, alreadyFlagged: inserted.length === 0 };
  }
  const inserted = await insertFlag;
  return { ok: true, alreadyFlagged: inserted.length === 0 };
}
