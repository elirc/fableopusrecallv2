import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  PAGE_SIZE,
  cardFiltersToQuery,
  escapeLike,
  likePattern,
  pageOffset,
  parseCardFilters,
  totalPages,
} from "@/lib/cards/filters";

describe("parseCardFilters", () => {
  it("returns defaults for empty params", () => {
    expect(parseCardFilters({})).toEqual(DEFAULT_FILTERS);
  });

  it("parses every supported filter", () => {
    expect(
      parseCardFilters({ q: "  join  ", track: "databases", type: "mcq", status: "flagged", tag: "SQL", flagged: "1", page: "3" }),
    ).toEqual({ q: "join", track: "databases", type: "mcq", status: "flagged", tag: "sql", flagged: true, page: 3 });
  });

  it("ignores unknown enum values", () => {
    const f = parseCardFilters({ type: "essay", status: "deleted" });
    expect(f.type).toBeNull();
    expect(f.status).toBeNull();
  });

  it("falls back to page 1 for malformed or non-positive pages", () => {
    for (const page of ["0", "-2", "abc", "1.5", ""]) {
      expect(parseCardFilters({ page }).page).toBe(1);
    }
  });

  it("takes the first value of repeated params", () => {
    expect(parseCardFilters({ type: ["cloze", "basic"] }).type).toBe("cloze");
  });

  it("accepts checkbox-style flagged values and rejects others", () => {
    expect(parseCardFilters({ flagged: "on" }).flagged).toBe(true);
    expect(parseCardFilters({ flagged: "true" }).flagged).toBe(true);
    expect(parseCardFilters({ flagged: "0" }).flagged).toBe(false);
  });

  it("caps the search query length", () => {
    expect(parseCardFilters({ q: "x".repeat(500) }).q).toHaveLength(200);
  });
});

describe("cardFiltersToQuery", () => {
  it("omits defaults", () => {
    expect(cardFiltersToQuery(DEFAULT_FILTERS)).toBe("");
  });

  it("round-trips through the parser", () => {
    const f = parseCardFilters({ q: "a b&c", track: "t", type: "basic", flagged: "1", page: "2" });
    const qs = cardFiltersToQuery(f);
    const parsed = parseCardFilters(Object.fromEntries(new URLSearchParams(qs.slice(1))));
    expect(parsed).toEqual(f);
  });

  it("applies a patch, e.g. for pagination", () => {
    expect(cardFiltersToQuery({ ...DEFAULT_FILTERS, status: "retired" }, { page: 4 })).toBe("?status=retired&page=4");
  });
});

describe("escapeLike / likePattern", () => {
  it("escapes wildcards and the escape character", () => {
    expect(escapeLike("100%_done\\")).toBe("100\\%\\_done\\\\");
  });

  it("wraps the escaped query for substring matching", () => {
    expect(likePattern(" 50% ")).toBe("%50\\%%");
    expect(likePattern("   ")).toBeNull();
  });
});

describe("pagination", () => {
  it("computes offsets", () => {
    expect(pageOffset(1)).toBe(0);
    expect(pageOffset(3)).toBe(2 * PAGE_SIZE);
    expect(pageOffset(0)).toBe(0);
  });

  it("computes total pages with a minimum of one", () => {
    expect(totalPages(0)).toBe(1);
    expect(totalPages(50)).toBe(1);
    expect(totalPages(51)).toBe(2);
  });
});
