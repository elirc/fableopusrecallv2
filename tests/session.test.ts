import { describe, expect, it } from "vitest";
import { buildQueue, inScope, type Placement } from "@/lib/session";

const due = ["d1", "d2", "d3"];
const fresh = ["n1", "n2", "n3", "n4", "n5"];

describe("buildQueue", () => {
  it("puts due cards before new cards", () => {
    expect(buildQueue({ due, fresh, cap: 10, introducedToday: 0 })).toEqual([...due, ...fresh]);
  });

  it("enforces the new-card cap", () => {
    expect(buildQueue({ due, fresh, cap: 2, introducedToday: 0 })).toEqual([...due, "n1", "n2"]);
  });

  it("subtracts cards already introduced today", () => {
    expect(buildQueue({ due, fresh, cap: 4, introducedToday: 3 })).toEqual([...due, "n1"]);
    expect(buildQueue({ due, fresh, cap: 4, introducedToday: 9 })).toEqual(due);
  });

  it("cap 0 yields no new cards", () => {
    expect(buildQueue({ due, fresh, cap: 0, introducedToday: 0 })).toEqual(due);
  });

  it("never caps due cards", () => {
    const many = Array.from({ length: 50 }, (_, i) => `d${i}`);
    expect(buildQueue({ due: many, fresh, cap: 1, introducedToday: 0 })).toHaveLength(51);
  });
});

type Item = Placement & { id: string };
const item = (id: string, trackSlug: string, lessonSlug: string): Item => ({ id, trackSlug, lessonSlug });
const placeOf = (i: Item) => i;
const ids = (items: Item[]) => items.map((i) => i.id);

const scopedDue = [item("d-js-1", "js", "closures"), item("d-sql-1", "sql", "joins"), item("d-js-2", "js", "async")];
const scopedFresh = [
  item("n-sql-1", "sql", "joins"),
  item("n-js-1", "js", "closures"),
  item("n-js-2", "js", "async"),
  item("n-js-3", "js", "closures"),
  item("n-go-1", "go", "closures"),
];

describe("buildQueue with scope", () => {
  it("no scope or an empty scope keeps everything", () => {
    const all = [...ids(scopedDue), ...ids(scopedFresh)];
    expect(ids(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0 }))).toEqual(all);
    expect(ids(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: {}, placeOf }))).toEqual(all);
  });

  it("track scope keeps only that track's due and new cards", () => {
    const q = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["d-js-1", "d-js-2", "n-js-1", "n-js-2", "n-js-3"]);
  });

  it("lesson scope matches the slug in any track unless the track is also given", () => {
    const anyTrack = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { lesson: "closures" }, placeOf });
    expect(ids(anyTrack)).toEqual(["d-js-1", "n-js-1", "n-js-3", "n-go-1"]);
    const inJs = buildQueue({
      due: scopedDue,
      fresh: scopedFresh,
      cap: 10,
      introducedToday: 0,
      scope: { track: "js", lesson: "closures" },
      placeOf,
    });
    expect(ids(inJs)).toEqual(["d-js-1", "n-js-1", "n-js-3"]);
  });

  it("the new-card cap stays global: cards introduced elsewhere today use up the allowance", () => {
    const q = buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 3, introducedToday: 2, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["d-js-1", "d-js-2", "n-js-1"]);
  });

  it("the cap applies after filtering, so out-of-scope new cards do not consume it", () => {
    const q = buildQueue({ due: [], fresh: scopedFresh, cap: 2, introducedToday: 0, scope: { track: "js" }, placeOf });
    expect(ids(q)).toEqual(["n-js-1", "n-js-2"]);
  });

  it("an unmatched scope yields an empty queue", () => {
    expect(buildQueue({ due: scopedDue, fresh: scopedFresh, cap: 10, introducedToday: 0, scope: { track: "rust" }, placeOf })).toEqual([]);
  });

  it("inScope checks track and lesson independently", () => {
    const p = { trackSlug: "js", lessonSlug: "async" };
    expect(inScope(p, {})).toBe(true);
    expect(inScope(p, { track: "js" })).toBe(true);
    expect(inScope(p, { lesson: "async" })).toBe(true);
    expect(inScope(p, { track: "js", lesson: "closures" })).toBe(false);
    expect(inScope(p, { track: "sql", lesson: "async" })).toBe(false);
  });
});
