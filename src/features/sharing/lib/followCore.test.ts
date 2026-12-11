// src/features/sharing/lib/followCore.test.ts
import { describe, expect, it } from "vitest";
import {
  buildCopyToCloneMap,
  planFollowCheck,
  updateCount,
  type FollowRow,
  type ListingRow,
} from "@/features/sharing/lib/followCore";

const row = (noteId: string, copy: string, rev: number | null, extra: Partial<FollowRow> = {}): FollowRow => ({
  noteId,
  sourceNoteId: copy,
  shareRootId: "S",
  baseCopyRevision: rev,
  seenParentId: null,
  state: "following",
  ...extra,
});
const copyRow = (id: string, rev: number | null, extra: Partial<ListingRow> = {}): ListingRow => ({
  id,
  parent_id: null,
  title: id,
  revision: rev,
  updated_at: null,
  deleted_at: null,
  ...extra,
});
const run = (rows: ListingRow[], follow: FollowRow[]) => planFollowCheck([{ shareRootId: "S", rows }], follow);

describe("planFollowCheck", () => {
  it("sorts changed, unchanged, removed, moved and new notes", () => {
    const follow = [
      row("c-root", "root", 3),
      row("c-a", "a", 3, { seenParentId: "root" }),
      row("c-b", "b", 3, { seenParentId: "root" }),
      row("c-gone", "gone", 3),
      row("c-del", "del", 3),
    ];
    const listing = [
      copyRow("root", 3),
      copyRow("a", 5, { parent_id: "root" }), // changed
      copyRow("b", 3, { parent_id: "elsewhere" }), // unchanged content, moved
      copyRow("del", 4, { deleted_at: "2026-12-01" }), // deleted
      copyRow("fresh", 1, { parent_id: "a" }), // new under a followed note
      copyRow("stranger", 1, { parent_id: "not-followed" }), // not under a followed note
    ];
    const p = run(listing, follow).shares[0];
    expect(p.state).toBe("following");
    expect(p.changed).toEqual(["c-a"]);
    expect(p.unchanged.sort()).toEqual(["c-b", "c-root"]);
    expect(p.removed.sort()).toEqual(["c-del", "c-gone"]);
    expect(p.moved).toEqual(["c-b"]);
    expect(p.added).toEqual(["fresh"]);
    expect(p.addedParent).toEqual({ fresh: "a" });
    expect(p.counts).toEqual({ changed: 1, added: 1, removed: 2, moved: 1 });
  });

  it("counts moves as information, not as updates", () => {
    const p = run([copyRow("a", 3, { parent_id: "x" })], [row("c-a", "a", 3, { seenParentId: "root" })]);
    expect(p.total).toEqual({ changed: 0, added: 0, removed: 0, moved: 1 });
    expect(updateCount(p.total)).toBe(0);
    expect(updateCount({ changed: 2, added: 1, removed: 1, moved: 9 })).toBe(4);
  });

  it("a null seen parent never reports a move", () => {
    const p = run([copyRow("a", 3, { parent_id: "x" })], [row("c-a", "a", 3)]).shares[0];
    expect(p.moved).toEqual([]);
  });

  it("an empty listing pauses the share and reports nothing else", () => {
    const p = run([], [row("c-a", "a", 3), row("c-b", "b", 3)]);
    expect(p.shares[0].state).toBe("paused");
    expect(p.shares[0].counts).toEqual({ changed: 0, added: 0, removed: 0, moved: 0 });
    expect(p.total).toEqual({ changed: 0, added: 0, removed: 0, moved: 0 });
  });

  it("a paused share resumes by itself when the listing returns rows", () => {
    const p = run([copyRow("a", 3)], [row("c-a", "a", 3, { state: "paused" })]).shares[0];
    expect(p.state).toBe("following");
    expect(p.unchanged).toEqual(["c-a"]);
  });

  it("a share with no listing this run is unchecked and keeps its state", () => {
    const p = planFollowCheck([], [row("c-a", "a", 3)]);
    expect(p.shares).toEqual([]);
    expect(p.unchecked).toEqual(["S"]);
  });

  it("a row with no base is changed and flagged, so the first check shows every difference", () => {
    const p = run([copyRow("a", 3)], [row("c-a", "a", null)]).shares[0];
    expect(p.changed).toEqual(["c-a"]);
    expect(p.noBase).toEqual(["c-a"]);
  });

  it("an unknown or lower revision cannot be compared, so the diff decides", () => {
    const p = run([copyRow("a", null), copyRow("b", 1)], [row("c-a", "a", 3), row("c-b", "b", 3)]).shares[0];
    expect(p.changed.sort()).toEqual(["c-a", "c-b"]);
  });

  it("rows with no share root are listed for followLive.ts to fill in", () => {
    const p = planFollowCheck([], [row("c-a", "a", 3, { shareRootId: null }), row("c-b", "b", 3, { shareRootId: null, state: "stopped" })]);
    expect(p.needsShareRoot).toEqual(["c-a"]);
    expect(p.shares).toEqual([]);
  });

  it("stopped notes are never checked, and a stopped parent gets no new children", () => {
    const follow = [row("c-root", "root", 3, { state: "stopped" }), row("c-a", "a", 3)];
    const listing = [copyRow("root", 9), copyRow("a", 3, { parent_id: "root" }), copyRow("kid-of-root", 1, { parent_id: "root" }), copyRow("kid-of-a", 1, { parent_id: "a" })];
    const p = run(listing, follow).shares[0];
    expect(p.changed).toEqual([]);
    expect(p.unchanged).toEqual(["c-a"]);
    expect(p.added).toEqual(["kid-of-a"]);
  });

  it("a share whose rows are all stopped is skipped", () => {
    const p = run([copyRow("a", 9)], [row("c-a", "a", 3, { state: "stopped" })]);
    expect(p.shares).toEqual([]);
    expect(p.unchecked).toEqual([]);
  });

  it("keeps several shares apart", () => {
    const follow = [row("c-a", "a", 3), row("c-x", "x", 3, { shareRootId: "T" })];
    const p = planFollowCheck(
      [
        { shareRootId: "S", rows: [copyRow("a", 4)] },
        { shareRootId: "T", rows: [copyRow("x", 3)] },
      ],
      follow
    );
    expect(p.shares.map((s) => [s.shareRootId, s.counts.changed])).toEqual([["S", 1], ["T", 0]]);
    expect(p.total.changed).toBe(1);
  });

  it("handles a listing past one page (1,200 rows) with one change in it", () => {
    const listing = Array.from({ length: 1200 }, (_, i) => copyRow(`n${i}`, i === 1100 ? 8 : 2));
    const follow = Array.from({ length: 1200 }, (_, i) => row(`c${i}`, `n${i}`, 2));
    const p = run(listing, follow).shares[0];
    expect(p.changed).toEqual(["c1100"]);
    expect(p.unchanged).toHaveLength(1199);
  });
});

describe("buildCopyToCloneMap", () => {
  it("maps copy ids to clone ids for every row, stopped included", () => {
    const m = buildCopyToCloneMap([row("c-a", "a", 1), row("c-b", "b", 1, { state: "stopped" })]);
    expect([...m]).toEqual([["a", "c-a"], ["b", "c-b"]]);
  });
});

describe("planFollowCheck: new notes in new folders", () => {
  const follow = [row("c-root", "root", 3), row("c-a", "a", 3, { seenParentId: "root" })];

  it("a new folder arrives with everything under it, parents first, all anchored to the followed note", () => {
    const listing = [
      copyRow("root", 3),
      copyRow("a", 3, { parent_id: "root" }),
      copyRow("kid", 1, { parent_id: "folder" }), // listed before its parent on purpose
      copyRow("folder", 1, { parent_id: "a" }),
      copyRow("deep", 1, { parent_id: "kid" }),
    ];
    const p = run(listing, follow).shares[0];
    expect(p.added).toEqual(["folder", "kid", "deep"]);
    expect(p.addedParent).toEqual({ folder: "a", kid: "folder", deep: "kid" });
    expect(p.addedAnchor).toEqual({ folder: "a", kid: "a", deep: "a" });
    expect(p.counts.added).toBe(3);
  });

  it("a new note under a deleted note or under a stopped note is not added", () => {
    const rows2 = [row("c-root", "root", 3, { state: "stopped" }), row("c-a", "a", 3), row("c-b", "b", 3)];
    const listing = [
      copyRow("root", 3),
      copyRow("a", 3, { parent_id: "root" }),
      copyRow("b", 4, { parent_id: "root", deleted_at: "2026-12-01" }),
      copyRow("under-stopped", 1, { parent_id: "root" }),
      copyRow("under-deleted", 1, { parent_id: "b" }),
      copyRow("under-deleted-folder-kid", 1, { parent_id: "under-deleted" }),
    ];
    const p = run(listing, rows2).shares[0];
    expect(p.added).toEqual([]);
  });

  it("a deleted new note is not added, and neither is anything under it", () => {
    const listing = [copyRow("root", 3), copyRow("a", 3, { parent_id: "root" }), copyRow("gone", 1, { parent_id: "a", deleted_at: "2026-12-01" }), copyRow("under-gone", 1, { parent_id: "gone" })];
    expect(run(listing, follow).shares[0].added).toEqual([]);
  });

  it("a note that already has a row is never reported as new", () => {
    const listing = [copyRow("root", 3), copyRow("a", 3, { parent_id: "root" })];
    const p = run(listing, follow).shares[0];
    expect(p.added).toEqual([]);
    expect(p.addedAnchor).toEqual({});
  });
});

describe("planFollowCheck: notes the person removed", () => {
  const follow = [row("c-root", "root", 3), row("c-a", "a", 3, { seenParentId: "root" })];
  const listing = [
    copyRow("root", 3),
    copyRow("a", 3, { parent_id: "root" }),
    copyRow("trashed", 1, { parent_id: "a" }),
    copyRow("trashed-kid", 1, { parent_id: "trashed" }),
    copyRow("fresh", 1, { parent_id: "a" }),
  ];
  it("a copy whose clone was trashed or deleted is not offered as new, and nothing under it is", () => {
    const p = planFollowCheck([{ shareRootId: "S", rows: listing }], follow, new Set(["trashed"])).shares[0];
    expect(p.added).toEqual(["fresh"]);
    expect(p.counts.added).toBe(1);
  });
  it("without a removed set every new note is offered, as before", () => {
    expect(run(listing, follow).shares[0].added).toEqual(["trashed", "fresh", "trashed-kid"]);
  });
});

