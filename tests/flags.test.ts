import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { insertOpenFlag } from "@/lib/queries/flags";

const db = drizzle(neon("postgresql://user:pass@localhost/db"), { schema });

describe("insertOpenFlag (partial unique index from migration 0001)", () => {
  const q = insertOpenFlag(db, { cardId: 7, reason: "wrong", note: null }).toSQL();

  it("targets the open-flag index: (card_id, reason) WHERE resolved_at IS NULL", () => {
    expect(q.sql).toContain('on conflict ("card_id","reason") where "resolved_at" is null do nothing');
  });

  it("returns the inserted id, so an empty result means the card was already flagged", () => {
    expect(q.sql).toMatch(/returning "id"$/);
  });

  it("repeats the columns and predicate of the index in migration 0001", () => {
    const migration = readFileSync(new URL("../src/db/migrations/0001_hardening.sql", import.meta.url), "utf8");
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "card_flags_open_card_reason_uq" ON "card_flags" USING btree ("card_id","reason") WHERE "card_flags"."resolved_at" IS NULL',
    );
  });
});
