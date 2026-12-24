// Where each page sits in the scrolling column. Pure.

export const PAGE_GAP = 16;
/** Pages drawn on each side of the visible ones. */
const OVERSCAN = 1;

/** Top of each page, plus one final entry for the total height. */
export function pageTops(heights: number[]): number[] {
  const tops = [PAGE_GAP];
  for (const h of heights) tops.push(tops[tops.length - 1] + h + PAGE_GAP);
  return tops;
}

/** 1-based page under the vertical position `y`. */
export function pageAt(tops: number[], y: number): number {
  let lo = 0, hi = Math.max(0, tops.length - 2);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (tops[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

export function pagesToDraw(tops: number[], scrollTop: number, viewHeight: number): [number, number] {
  const count = tops.length - 1;
  return [
    Math.max(1, pageAt(tops, scrollTop) - OVERSCAN),
    Math.min(count, pageAt(tops, scrollTop + viewHeight) + OVERSCAN),
  ];
}
