import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import { cardFlags, type FlagReason } from "@/db/schema";

/**
 * `INSERT INTO card_flags ... ON CONFLICT (card_id, reason) WHERE resolved_at IS NULL DO NOTHING
 * RETURNING id`. The conflict target names the partial unique index `card_flags_open_card_reason_uq`
 * from migration 0001 (Postgres needs the predicate to infer a partial index), so a second open
 * flag for the same card and reason inserts nothing and returns no row: that is how the caller
 * knows the card was already flagged, with no check-before-insert race.
 */
export function insertOpenFlag(db: Db, values: { cardId: number; reason: FlagReason; note: string | null }) {
  return db
    .insert(cardFlags)
    .values(values)
    .onConflictDoNothing({
      target: [cardFlags.cardId, cardFlags.reason],
      // Unqualified column, as in the index definition.
      where: sql`${sql.identifier(cardFlags.resolvedAt.name)} is null`,
    })
    .returning({ id: cardFlags.id });
}
