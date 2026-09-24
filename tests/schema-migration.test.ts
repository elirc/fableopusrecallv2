import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Reviews F10, F15, O13: migration 0001 must carry the type changes, checks and partial index.
const sql = readFileSync(new URL("../src/db/migrations/0001_hardening.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../src/db/migrations/meta/_journal.json", import.meta.url), "utf8")) as {
  entries: { idx: number; tag: string }[];
};

describe("migration 0001_hardening", () => {
  it("is registered in the journal after 0000", () => {
    expect(journal.entries.map((e) => e.tag)).toEqual(["0000_init", "0001_hardening"]);
  });

  it.each([
    ['"card_states"', '"stability"'],
    ['"card_states"', '"difficulty"'],
    ['"review_logs"', '"stability"'],
    ['"review_logs"', '"difficulty"'],
  ])("widens %s.%s to double precision", (table, column) => {
    expect(sql).toContain(`ALTER TABLE ${table} ALTER COLUMN ${column} SET DATA TYPE double precision`);
  });

  it.each([
    '"cards"."difficulty" BETWEEN 1 AND 3',
    '"card_states"."state" BETWEEN 0 AND 3',
    '"review_logs"."rating" BETWEEN 1 AND 4',
    '"review_logs"."state" BETWEEN 0 AND 3',
    '"user_stats"."id" = 1',
  ])("adds CHECK (%s)", (condition) => {
    expect(sql).toContain(`CHECK (${condition})`);
  });

  it("adds the partial unique index on open flags, after resolving duplicates", () => {
    const index =
      'CREATE UNIQUE INDEX "card_flags_open_card_reason_uq" ON "card_flags" USING btree ("card_id","reason") WHERE "card_flags"."resolved_at" IS NULL';
    expect(sql).toContain(index);
    const dedupe = sql.indexOf('UPDATE "card_flags"');
    expect(dedupe).toBeGreaterThanOrEqual(0);
    expect(dedupe).toBeLessThan(sql.indexOf(index));
  });

  it("every statement is separated by a breakpoint", () => {
    const statements = sql.split("--> statement-breakpoint").map((s) => s.trim());
    expect(statements.every((s) => s.length > 0)).toBe(true);
    expect(statements).toHaveLength(11);
  });
});
