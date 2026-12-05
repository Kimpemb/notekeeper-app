// src/features/sharing/lib/sharedColumn.test.ts
import { describe, expect, it } from "vitest";
import {
  collapseCrumbs,
  groupSharesByAuthor,
  pathToNode,
  relativeUpdated,
} from "@/features/sharing/lib/sharedColumn";
import type { SharedShare, TreeNode } from "@/features/sharing/lib/sharedRows";

function share(rootId: string, ownerId: string, authorText: string): SharedShare {
  return {
    rootId,
    title: rootId,
    ownerId,
    role: "read",
    authorHandle: null,
    authorName: null,
    authorText,
    byText: `by ${authorText}`,
    updatedAt: null,
    updatedText: "",
    viaTeams: [],
    viaText: "",
  };
}

describe("groupSharesByAuthor", () => {
  it("returns no groups for no shares", () => {
    expect(groupSharesByAuthor([])).toEqual([]);
  });

  it("groups by author, keeping first-seen group order and incoming share order", () => {
    const groups = groupSharesByAuthor([
      share("a1", "u-amy", "@amy"),
      share("w1", "u-will", "@williams"),
      share("a2", "u-amy", "@amy"),
      share("w2", "u-will", "@williams"),
    ]);
    expect(groups.map((g) => g.heading)).toEqual(["@amy", "@williams"]);
    expect(groups[0].shares.map((s) => s.rootId)).toEqual(["a1", "a2"]);
    expect(groups[1].shares.map((s) => s.rootId)).toEqual(["w1", "w2"]);
  });

  it("keeps two authors with the same label apart", () => {
    const groups = groupSharesByAuthor([
      share("x", "u1", "Unknown sender"),
      share("y", "u2", "Unknown sender"),
    ]);
    expect(groups).toHaveLength(2);
  });
});

describe("relativeUpdated", () => {
  const now = new Date(2026, 11, 5, 12, 0, 0).getTime();
  const ago = (ms: number) => now - ms;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  it("says just now under a minute, and for a time slightly in the future", () => {
    expect(relativeUpdated(ago(20_000), now)).toBe("Updated just now");
    expect(relativeUpdated(now + 5_000, now)).toBe("Updated just now");
  });
  it("counts minutes, hours and days", () => {
    expect(relativeUpdated(ago(5 * MIN), now)).toBe("Updated 5 min ago");
    expect(relativeUpdated(ago(HOUR), now)).toBe("Updated 1 hour ago");
    expect(relativeUpdated(ago(2 * HOUR + 10 * MIN), now)).toBe("Updated 2 hours ago");
    expect(relativeUpdated(ago(DAY), now)).toBe("Updated 1 day ago");
    expect(relativeUpdated(ago(3 * DAY), now)).toBe("Updated 3 days ago");
  });
  it("falls back to the dated form from a week on", () => {
    const old = new Date(2026, 10, 2, 9, 0, 0).getTime();
    expect(relativeUpdated(old, now)).toBe("Updated 2 Nov 2026");
  });
  it("gives an empty string for an unknown time", () => {
    expect(relativeUpdated(null, now)).toBe("");
    expect(relativeUpdated(undefined, now)).toBe("");
    expect(relativeUpdated(Number.NaN, now)).toBe("");
  });
});

const tree: TreeNode = {
  id: "r",
  title: "Root",
  children: [
    { id: "a", title: "A", children: [{ id: "a1", title: "A1", children: [{ id: "a1x", title: "A1X", children: [] }] }] },
    { id: "b", title: "B", children: [] },
  ],
};

describe("pathToNode", () => {
  it("gives the root alone for the root", () => {
    expect(pathToNode(tree, "r")).toEqual([{ id: "r", title: "Root" }]);
  });
  it("gives the path from the root down", () => {
    expect(pathToNode(tree, "a1x").map((c) => c.id)).toEqual(["r", "a", "a1", "a1x"]);
    expect(pathToNode(tree, "b").map((c) => c.title)).toEqual(["Root", "B"]);
  });
  it("is empty for an unknown id, no id, or no tree", () => {
    expect(pathToNode(tree, "zzz")).toEqual([]);
    expect(pathToNode(tree, null)).toEqual([]);
    expect(pathToNode(null, "r")).toEqual([]);
  });
});

describe("collapseCrumbs", () => {
  const crumbs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, title: `N${i}` }));

  it("shows a short path whole", () => {
    const c = collapseCrumbs(crumbs(4));
    expect(c.head).toHaveLength(4);
    expect(c.hidden).toEqual([]);
    expect(c.tail).toEqual([]);
  });
  it("keeps the first note and the last two, hiding the middle", () => {
    const c = collapseCrumbs(crumbs(6));
    expect(c.head.map((x) => x.id)).toEqual(["n0"]);
    expect(c.hidden.map((x) => x.id)).toEqual(["n1", "n2", "n3"]);
    expect(c.tail.map((x) => x.id)).toEqual(["n4", "n5"]);
  });
  it("hides at least one note when it collapses", () => {
    const c = collapseCrumbs(crumbs(5));
    expect(c.hidden.map((x) => x.id)).toEqual(["n1", "n2"]);
  });
  it("handles an empty path", () => {
    expect(collapseCrumbs([])).toEqual({ head: [], hidden: [], tail: [] });
  });
});
