// src/features/sharing/lib/sharedRows.test.ts
import { describe, expect, it } from "vitest";
import {
  buildShareList,
  buildShareTree,
  countTree,
  grantsFromRoots,
  isoToMs,
  newestUpdated,
  type TreeRow,
} from "@/features/sharing/lib/sharedRows";

const T1 = Date.UTC(2026, 10, 1);
const T2 = Date.UTC(2026, 11, 1);

describe("buildShareList", () => {
  const profiles = [{ user_id: "u1", handle: "amy", display_name: "Amy Lee" }];

  it("shapes a row with its author and date", () => {
    const list = buildShareList({
      grants: [{ note_id: "r1", role: "read" }],
      roots: [{ id: "r1", title: "Plans", owner_id: "u1" }],
      profiles,
      newestByRoot: new Map([["r1", T2]]),
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ rootId: "r1", title: "Plans", role: "read", authorText: "@amy", byText: "by @amy", updatedAt: T2 });
    expect(list[0].updatedText).toMatch(/^Updated \d+ \w{3} 2026$/);
  });

  it("shows no team label when nothing says the share came through a team", () => {
    const list = buildShareList({
      grants: [{ note_id: "r1", role: "read" }],
      roots: [{ id: "r1", title: "Plans", owner_id: "u1" }],
      profiles,
      newestByRoot: new Map(),
    });
    expect(list[0].viaTeams).toEqual([]);
    expect(list[0].viaText).toBe("");
  });

  it("adds the team label from the via map, per share", () => {
    const list = buildShareList({
      grants: [
        { note_id: "r1", role: "read" },
        { note_id: "r2", role: "read" },
        { note_id: "r3", role: "read" },
      ],
      roots: [
        { id: "r1", title: "A", owner_id: "u1" },
        { id: "r2", title: "B", owner_id: "u1" },
        { id: "r3", title: "C", owner_id: "u1" },
      ],
      profiles,
      newestByRoot: new Map(),
      via: new Map([
        ["r1", { teamNames: ["Design"], direct: false }],
        ["r2", { teamNames: ["Design", "Ops"], direct: true }],
      ]),
    });
    const by = new Map(list.map((s) => [s.rootId, s]));
    expect(by.get("r1")?.viaText).toBe("via Design");
    expect(by.get("r2")?.viaText).toBe("directly and via Design, Ops");
    expect(by.get("r2")?.viaTeams).toEqual(["Design", "Ops"]);
    expect(by.get("r3")?.viaText).toBe("");
  });

  it("drops grants whose root was not returned and de-duplicates", () => {
    const list = buildShareList({
      grants: [
        { note_id: "r1", role: "read" },
        { note_id: "gone", role: "read" },
        { note_id: "r1", role: "read" },
      ],
      roots: [{ id: "r1", title: "Plans", owner_id: "u1" }],
      profiles,
      newestByRoot: new Map(),
    });
    expect(list.map((s) => s.rootId)).toEqual(["r1"]);
  });

  it("uses Unknown sender when the author has no profile", () => {
    const list = buildShareList({
      grants: [{ note_id: "r1", role: "read" }],
      roots: [{ id: "r1", title: "Plans", owner_id: "nobody" }],
      profiles,
      newestByRoot: new Map(),
    });
    expect(list[0].authorText).toBe("Unknown sender");
    expect(list[0].updatedText).toBe("");
  });

  it("names an empty title Untitled", () => {
    const list = buildShareList({
      grants: [{ note_id: "r1", role: "read" }],
      roots: [{ id: "r1", title: "  ", owner_id: "u1" }],
      profiles,
      newestByRoot: new Map(),
    });
    expect(list[0].title).toBe("Untitled");
  });

  it("sorts newest first, unknown last, ties by title", () => {
    const list = buildShareList({
      grants: ["a", "b", "c", "d"].map((id) => ({ note_id: id, role: "read" })),
      roots: [
        { id: "a", title: "Old", owner_id: "u1" },
        { id: "b", title: "New", owner_id: "u1" },
        { id: "c", title: "Unknown", owner_id: "u1" },
        { id: "d", title: "Another old", owner_id: "u1" },
      ],
      profiles,
      newestByRoot: new Map([["a", T1], ["b", T2], ["d", T1]]),
    });
    expect(list.map((s) => s.title)).toEqual(["New", "Another old", "Old", "Unknown"]);
  });
});

const row = (id: string, parent: string | null, sort = 0, title: string | null = id): TreeRow => ({
  id,
  title,
  parent_id: parent,
  sort_order: sort,
  updated_at: null,
});

describe("buildShareTree", () => {
  it("nests children under their parents, ordered by sort_order then title", () => {
    const tree = buildShareTree(
      [row("r", null), row("b", "r", 2), row("a", "r", 1), row("a1", "a", 0), row("c", "r", 2, "Alpha")],
      "r"
    );
    expect(tree?.children.map((c) => c.id)).toEqual(["a", "c", "b"]); // 1, then 2 by title (Alpha < b)
    expect(tree?.children[0].children.map((c) => c.id)).toEqual(["a1"]);
    expect(countTree(tree!)).toBe(5);
  });

  it("returns null when the root row is missing", () => {
    expect(buildShareTree([row("x", "r")], "r")).toBeNull();
  });

  it("shows a note whose parent is not in the share directly under the root", () => {
    const tree = buildShareTree([row("r", null), row("lost", "missing"), row("kid", "lost")], "r");
    const ids = tree!.children.map((c) => c.id).sort();
    expect(ids).toEqual(["kid", "lost"]);
    expect(countTree(tree!)).toBe(3); // nothing lost
  });

  it("survives a loop without hanging or duplicating", () => {
    const tree = buildShareTree([row("r", null), row("x", "y"), row("y", "x")], "r");
    expect(countTree(tree!)).toBe(3);
  });

  it("ignores the root's own parent pointer", () => {
    const tree = buildShareTree([row("r", "r")], "r");
    expect(countTree(tree!)).toBe(1);
  });

  it("names an empty title Untitled", () => {
    const tree = buildShareTree([row("r", null, 0, null)], "r");
    expect(tree?.title).toBe("Untitled");
  });
});

describe("times", () => {
  it("parses ISO strings and rejects junk", () => {
    expect(isoToMs("2026-12-02T10:00:00.000Z")).toBe(Date.UTC(2026, 11, 2, 10));
    expect(isoToMs(null)).toBeNull();
    expect(isoToMs("not a date")).toBeNull();
  });
  it("finds the newest update", () => {
    const rows: TreeRow[] = [
      { ...row("a", null), updated_at: "2026-11-01T00:00:00Z" },
      { ...row("b", "a"), updated_at: "2026-12-01T00:00:00Z" },
      { ...row("c", "a"), updated_at: null },
    ];
    expect(newestUpdated(rows)).toBe(Date.UTC(2026, 11, 1));
    expect(newestUpdated([row("x", null)])).toBeNull();
  });
});

describe("grantsFromRoots", () => {
  it("maps my_share_roots rows to the list builder's grant shape, one per root", () => {
    expect(
      grantsFromRoots([
        { root_id: "r1", role: "read" },
        { root_id: "r2", role: "suggest" },
        { root_id: "r1", role: "read" },
      ])
    ).toEqual([
      { note_id: "r1", role: "read" },
      { note_id: "r2", role: "suggest" },
    ]);
  });
  it("returns nothing for no roots", () => {
    expect(grantsFromRoots([])).toEqual([]);
  });
});
