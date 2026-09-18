import { describe, expect, it } from "vitest";
import { buildQueue } from "@/lib/session";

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
