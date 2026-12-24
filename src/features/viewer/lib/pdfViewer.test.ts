// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { pageTops, pageAt, pagesToDraw, PAGE_GAP } from "./pdfLayout";
import { findIn, squash, matchRanges } from "./pdfFind";

describe("page layout", () => {
  const tops = pageTops(Array(1200).fill(1000));
  it("maps a scroll position to its page", () => {
    expect(pageAt(tops, 0)).toBe(1);
    expect(pageAt(tops, tops[49])).toBe(50);
    expect(pageAt(tops, tops[50] - PAGE_GAP - 1)).toBe(50);
    expect(pageAt(tops, 10_000_000)).toBe(1200);
  });
  it("draws only a few pages of a long book", () => {
    expect(pagesToDraw(tops, tops[599], 800)).toEqual([597, 603]);
  });
});

describe("find", () => {
  it("finds a phrase broken across lines and elements", () => {
    expect(findIn(squash("Error\ndetection and error detection"), "Error Detection")).toHaveLength(2);
    const layer = document.createElement("div");
    layer.innerHTML = "<span>The error</span><br><span>detection step</span>";
    const ranges = matchRanges(layer, "error detection");
    expect(ranges).toHaveLength(1);
    expect(squash(ranges[0].toString())).toBe("errordetection");
  });
});
