import { describe, it, expect } from "vitest";
import { parseRanges, splitAtStarts } from "./export";

describe("page range parsing", () => {
  it("parses ranges and singles, clamped to page count", () => {
    expect(parseRanges("1-3, 5, 9-20", 10)).toEqual([[0, 1, 2], [4], [8, 9]]);
  });
  it("splits at bookmark start pages", () => {
    expect(splitAtStarts([2, 5], 7)).toEqual([
      [0, 1],
      [2, 3, 4],
      [5, 6],
    ]);
  });
});
