import { describe, expect, it } from "vitest";
import { statusForScore } from "@/lib/review-thresholds";

describe("statusForScore", () => {
  it("maps scores to statuses", () => {
    expect(statusForScore(5)).toEqual({ status: "active", tags: [] });
    expect(statusForScore(4)).toEqual({ status: "active", tags: [] });
    expect(statusForScore(3)).toEqual({ status: "active", tags: ["needs-polish"] });
    expect(statusForScore(2)).toEqual({ status: "rejected", tags: [] });
    expect(statusForScore(1)).toEqual({ status: "rejected", tags: [] });
  });
});
