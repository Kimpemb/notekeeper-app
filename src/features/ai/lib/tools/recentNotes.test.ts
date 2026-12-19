import { describe, it, expect } from "vitest";
import {
  clampLimit, descendantIds, selectRecent, notePath, firstLine, timeAgo, dayLabel, type RecentRow,
} from "./recentNotes";

const row = (id: string, parent_id: string | null, updated_at: number, created_at = updated_at): RecentRow =>
  ({ id, title: id.toUpperCase(), parent_id, updated_at, created_at, source_type: "note" });

const rows: RecentRow[] = [
  row("a", null, 100, 5),
  row("b", "a", 300, 1),
  row("c", "b", 200, 9),
  row("d", null, 400, 3),
  row("e", "d", 50, 8),
];
const ids = (r: RecentRow[]) => r.map((x) => x.id);

describe("selectRecent", () => {
  it("returns the newest edited first", () => {
    expect(ids(selectRecent(rows))).toEqual(["d", "b", "c", "a", "e"]);
  });
  it("can sort by creation time", () => {
    expect(ids(selectRecent(rows, { sort: "created" }))).toEqual(["c", "e", "a", "d", "b"]);
  });
  it("applies the limit", () => {
    expect(ids(selectRecent(rows, { limit: 2 }))).toEqual(["d", "b"]);
  });
  it("only looks inside a parent, at any depth, and never returns the parent itself", () => {
    expect(ids(selectRecent(rows, { parentId: "a" }))).toEqual(["b", "c"]);
  });
  it("filters by since", () => {
    expect(ids(selectRecent(rows, { sinceMs: 200 }))).toEqual(["d", "b", "c"]);
  });
  it("keeps input order for ties", () => {
    const tie = [row("x", null, 10), row("y", null, 10), row("z", null, 10)];
    expect(ids(selectRecent(tie))).toEqual(["x", "y", "z"]);
  });
  it("returns nothing for an unknown parent", () => {
    expect(selectRecent(rows, { parentId: "nope" })).toEqual([]);
  });
});

describe("clampLimit", () => {
  it("defaults to 10 and stays within 1..50", () => {
    expect(clampLimit(undefined)).toBe(10);
    expect(clampLimit("5")).toBe(10);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-3)).toBe(1);
    expect(clampLimit(999)).toBe(50);
    expect(clampLimit(7.9)).toBe(7);
    expect(clampLimit(NaN)).toBe(10);
  });
});

describe("descendantIds", () => {
  it("survives a parent loop", () => {
    const loop = [row("p", "q", 1), row("q", "p", 1)];
    expect(descendantIds(loop, "p")).toEqual(new Set(["q"]));
  });
});

describe("notePath", () => {
  const map = new Map(rows.map((r) => [r.id, r]));
  it("joins titles from the top", () => {
    expect(notePath("c", map)).toBe("A / B / C");
    expect(notePath("d", map)).toBe("D");
  });
  it("marks a hidden or missing parent", () => {
    expect(notePath("z", new Map([["z", { title: "Z", parent_id: "gone" }]]))).toBe("… / Z");
  });
  it("labels an empty title and survives loops", () => {
    expect(notePath("m", new Map([["m", { title: " ", parent_id: "n" }], ["n", { title: "N", parent_id: "m" }]])))
      .toBe("N / Untitled");
  });
});

describe("firstLine", () => {
  it("skips blank lines and trims", () => {
    expect(firstLine("\n  \n  Hello world  \nsecond")).toBe("Hello world");
  });
  it("shortens long lines", () => {
    expect(firstLine("x".repeat(200), 10)).toBe("xxxxxxxxxx…");
  });
  it("handles empty input", () => {
    expect(firstLine("")).toBe("");
    expect(firstLine(null)).toBe("");
  });
});

describe("timeAgo", () => {
  const now = 1_000_000_000_000;
  it("reads naturally", () => {
    expect(timeAgo(now - 20_000, now)).toBe("just now");
    expect(timeAgo(now - 60_000, now)).toBe("1 minute ago");
    expect(timeAgo(now - 5 * 3_600_000, now)).toBe("5 hours ago");
    expect(timeAgo(now - 3 * 86_400_000, now)).toBe("3 days ago");
    expect(timeAgo(now - 65 * 86_400_000, now)).toBe("2 months ago");
    expect(timeAgo(now - 800 * 86_400_000, now)).toBe("2 years ago");
  });
  it("does not go negative for a future time", () => {
    expect(timeAgo(now + 5000, now)).toBe("just now");
  });
});

describe("dayLabel", () => {
  const now = new Date(2026, 11, 19, 15, 0).getTime();   // Sat 19 Dec 2026, 15:00 local
  it("calls the same calendar day Today, even late at night", () => {
    expect(dayLabel(new Date(2026, 11, 19, 0, 5).getTime(), now)).toBe("Today");
  });
  it("calls 20 hours ago Yesterday when it crossed midnight", () => {
    expect(dayLabel(now - 20 * 3_600_000, now)).toBe("Yesterday");
  });
  it("names an earlier day this year with its weekday", () => {
    expect(dayLabel(new Date(2026, 11, 16, 9, 0).getTime(), now)).toBe("Wednesday, Dec 16");
  });
  it("adds the year for an earlier year", () => {
    expect(dayLabel(new Date(2025, 11, 30, 9, 0).getTime(), now)).toBe("Dec 30, 2025");
  });
});
