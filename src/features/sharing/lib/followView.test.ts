// src/features/sharing/lib/followView.test.ts
import { describe, expect, it } from "vitest";
import { dotAncestors } from "@/features/sharing/lib/followView";
import type { BlockDiffResult } from "@/features/notes/lib/threeWayDiff";
import { planFollowCheck, type ListingRow } from "@/features/sharing/lib/followCore";
import {
  blockChanges,
  blockText,
  buildRootViews,
  detailLines,
  dotRoots,
  totalCounts,
  untrackedTops,
  type LoadedFollowRow,
} from "@/features/sharing/lib/followView";

const row = (noteId: string, copy: string, root: string, extra: Partial<LoadedFollowRow> = {}): LoadedFollowRow => ({
  noteId,
  sourceNoteId: copy,
  shareRootId: "S",
  baseCopyRevision: 3,
  seenParentId: null,
  state: "following",
  cloneRootId: root,
  ownerId: "owner",
  lastCheckedAt: null,
  ...extra,
});
const cp = (id: string, rev: number, extra: Partial<ListingRow> = {}): ListingRow => ({ id, parent_id: null, title: id, revision: rev, updated_at: null, deleted_at: null, ...extra });

const rows = [row("c-root", "root", "c-root"), row("c-a", "a", "c-root"), row("d-root", "droot", "d-root", { shareRootId: "T" })];

describe("buildRootViews", () => {
  it("counts per clone root and sets the chip state", () => {
    const plan = planFollowCheck(
      [
        { shareRootId: "S", rows: [cp("root", 3), cp("a", 5, { parent_id: "root" }), cp("new1", 1, { parent_id: "a" })] },
        { shareRootId: "T", rows: [cp("droot", 3)] },
      ],
      rows
    );
    const v = buildRootViews(rows, plan, { S: "2026-12-09T10:00:00Z", T: null });
    expect(v.get("c-root")).toMatchObject({ state: "updates", updates: 2, counts: { changed: 1, added: 1, removed: 0, moved: 0 }, publishedAt: "2026-12-09T10:00:00Z" });
    expect(v.get("d-root")).toMatchObject({ state: "up_to_date", updates: 0 });
    expect(totalCounts(v.values())).toEqual({ changed: 1, added: 1, removed: 0, moved: 0 });
  });
  it("a share with an empty listing shows as paused", () => {
    const plan = planFollowCheck([{ shareRootId: "S", rows: [] }], rows.slice(0, 2));
    expect(buildRootViews(rows.slice(0, 2), plan, {}).get("c-root")?.state).toBe("paused");
  });
  it("with no plan yet it shows the stored state and no counts", () => {
    const v = buildRootViews([row("c-root", "root", "c-root", { state: "paused", lastCheckedAt: 50 })], null, {});
    expect(v.get("c-root")).toMatchObject({ state: "paused", updates: 0, lastCheckedAt: 50 });
  });
  it("moves are information only, and stopped rows are left out", () => {
    const moved = [row("c-a", "a", "c-root", { seenParentId: "root" }), row("c-x", "x", "c-stop", { state: "stopped" })];
    const plan = planFollowCheck([{ shareRootId: "S", rows: [cp("a", 3, { parent_id: "elsewhere" })] }], moved);
    const v = buildRootViews(moved, plan, {});
    expect(v.get("c-root")).toMatchObject({ state: "up_to_date", updates: 0, counts: { moved: 1 } });
    expect(v.has("c-stop")).toBe(false);
  });
  it("takes the newest check time among a root's notes", () => {
    const rs = [row("c-root", "root", "c-root", { lastCheckedAt: 10 }), row("c-a", "a", "c-root", { lastCheckedAt: 30 })];
    expect(buildRootViews(rs, null, {}).get("c-root")?.lastCheckedAt).toBe(30);
  });
});

describe("dotRoots", () => {
  it("marks changed and removed notes and the parent of a new note, not moved ones", () => {
    const rs = [row("c-root", "root", "c-root", { seenParentId: null }), row("c-a", "a", "c-root"), row("c-b", "b", "c-root"), row("c-c", "c", "c-root", { seenParentId: "root" })];
    const plan = planFollowCheck(
      [{ shareRootId: "S", rows: [cp("root", 3), cp("a", 9, { parent_id: "root" }), cp("c", 3, { parent_id: "zzz" }), cp("n", 1, { parent_id: "root" })] }],
      rs
    );
    const dots = dotRoots(rs, plan);
    expect([...dots.keys()].sort()).toEqual(["c-a", "c-b", "c-root"]);
    expect(dots.get("c-a")).toBe("c-root");
    expect(dotRoots(rs, null).size).toBe(0);
  });
});

describe("untrackedTops", () => {
  it("lists cloned notes with no row whose parent is not itself cloned", () => {
    const forks = [
      { id: "t1", parentId: null, ownerId: "o", sourceNoteId: "s1" },
      { id: "t1-child", parentId: "t1", ownerId: "o", sourceNoteId: "s2" },
      { id: "tracked", parentId: null, ownerId: "o", sourceNoteId: "s3" },
      { id: "moved-into-own", parentId: "plain-note", ownerId: "o", sourceNoteId: "s4" },
    ];
    expect(untrackedTops(forks, [{ noteId: "tracked" }]).map((f) => f.id)).toEqual(["t1", "moved-into-own"]);
  });
});

describe("blockText and blockChanges", () => {
  const block = (id: string, text: string) => JSON.stringify({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
  const snap = (id: string, text: string) => ({ blockId: id, content: block(id, text), hash: text });

  it("reads the text of a block, shortens long ones, and copes with bad input", () => {
    expect(blockText(block("a", "Hello  world"))).toBe("Hello world");
    expect(blockText(JSON.stringify({ type: "paragraph", content: [] }))).toBe("(empty)");
    expect(blockText("nope")).toBeNull();
    expect(blockText(undefined)).toBeNull();
    expect(blockText(block("a", "x".repeat(400)))?.length).toBe(280);
  });

  it("lists decisions first, then source changes, and skips kept and unchanged blocks", () => {
    const results: BlockDiffResult[] = [
      { blockId: "p", classification: "pulled_theirs", theirs: snap("p", "new text"), mine: snap("p", "old text") },
      { blockId: "k", classification: "kept_mine", mine: snap("k", "mine only") },
      { blockId: "c", classification: "conflict", theirs: snap("c", "src"), mine: snap("c", "mine") },
      { blockId: "d", classification: "source_deleted", mine: snap("d", "still here") },
      { blockId: "r", classification: "mine_deleted_theirs_edited", theirs: snap("r", "edited upstream") },
      { blockId: "n", classification: "added", theirs: snap("n", "brand new") },
      { blockId: "m", classification: "added", mine: snap("m", "my new block") },
    ];
    const out = blockChanges(results);
    expect(out.map((c) => [c.blockId, c.kind])).toEqual([["c", "decision"], ["d", "decision"], ["r", "decision"], ["p", "from_source"], ["n", "from_source"]]);
    expect(out[0]).toMatchObject({ yours: "mine", source: "src" });
    expect(out[1]).toMatchObject({ yours: "still here", source: null });
    expect(out[2]).toMatchObject({ yours: null, source: "edited upstream" });
  });

  it("caps the list at 20", () => {
    const many: BlockDiffResult[] = Array.from({ length: 30 }, (_, i) => ({ blockId: `b${i}`, classification: "pulled_theirs", theirs: snap(`b${i}`, "t"), mine: snap(`b${i}`, "m") }));
    expect(blockChanges(many)).toHaveLength(20);
  });
});

describe("detailLines", () => {
  const D = (title: string, tags: string | null = null) => ({ title, tags, frontmatter: null });
  it("says what changes and what differs", () => {
    expect(detailLines({ title: "take_theirs", tags: "same", frontmatter: "same" }, D("New"), D("Old"))).toEqual(["Title changes to \u201cNew\u201d."]);
    expect(detailLines({ title: "decide", tags: "take_theirs", frontmatter: "decide" }, D("S", "a"), D("M", null))).toEqual([
      "Title differs: yours \u201cM\u201d, the source \u201cS\u201d.",
      "Tags change to \u201ca\u201d.",
      "Note properties differ from the source.",
    ]);
    expect(detailLines({ title: "keep_mine", tags: "same", frontmatter: "same" }, D("S"), D("M"))).toEqual([]);
  });
});

import { groupForDialog, type NoteDiff } from "@/features/sharing/lib/followView";

describe("groupForDialog", () => {
  const sum = (status: NoteDiff["summary"]["status"]) => ({ status, hasBase: true, fromSource: 1, copyOnly: 0, conflicts: 0, removedInSource: 0, copyDeletedSourceEdited: 0, reviewBlockIds: [] });
  const diff = (noteId: string, status: NoteDiff["summary"]["status"], extra: Partial<NoteDiff> = {}): NoteDiff => ({
    noteId,
    title: noteId,
    summary: sum(status),
    details: { title: "same", tags: "same", frontmatter: "same" },
    detailLines: [],
    changes: [],
    noBase: false,
    theirsRevision: 5,
    safe: status === "source_only" || status === "both_mergeable",
    clearable: status === "unchanged" || status === "copy_only",
    ...extra,
  });

  const rs = [row("c-root", "root", "c-root"), row("c-a", "a", "c-root"), row("c-b", "b", "c-root"), row("c-c", "c", "c-root", { seenParentId: "root" }), row("d-root", "droot", "d-root", { shareRootId: "T" })];
  const plan = planFollowCheck(
    [
      { shareRootId: "S", rows: [cp("root", 3), cp("a", 5), cp("b", 6), cp("c", 3, { parent_id: "elsewhere" }), cp("fresh", 1, { parent_id: "root" })] },
      { shareRootId: "T", rows: [cp("droot", 3), cp("other-new", 1, { parent_id: "droot" })] },
    ],
    [...rs.slice(0, 4).filter((r) => r.noteId !== "c-b"), row("c-gone", "gone", "c-root"), rs[4]]
  );
  const titleOf = (id: string) => `T:${id}`;

  it("sorts the diffs by status and adds new, removed and moved notes of this root only", () => {
    const g = groupForDialog("c-root", [diff("c-a", "source_only"), diff("c-b", "needs_review"), diff("d-root", "both_mergeable"), diff("c-root", "copy_only")], plan, [...rs, row("c-gone", "gone", "c-root")], { fresh: "Fresh note", "other-new": "Other" }, titleOf);
    expect(g.updated.map((d) => d.noteId)).toEqual(["c-a"]);
    expect(g.decide.map((d) => d.noteId)).toEqual(["c-b"]);
    expect(g.both).toEqual([]); // d-root belongs to another clone
    expect(g.added).toEqual([{ copyId: "fresh", title: "Fresh note" }]);
    expect(g.removed).toEqual([{ noteId: "c-gone", title: "T:c-gone" }]);
    expect(g.moved).toEqual([{ noteId: "c-c", title: "T:c-c" }]);
    expect(g.safeCount).toBe(1);
    expect(g.empty).toBe(false);
  });
  it("puts a note whose title or tags need a decision under Needs your decision", () => {
    const decide = { title: "decide", tags: "same", frontmatter: "same" } as const;
    const g = groupForDialog("c-root", [diff("c-a", "both_mergeable", { details: decide, safe: false }), diff("c-b", "copy_only", { details: decide }), diff("c-c", "details_only", { details: decide })], null, rs, {}, titleOf);
    expect(g.decide.map((d) => d.noteId)).toEqual(["c-a", "c-b", "c-c"]);
    expect(g.both).toEqual([]);
    expect(g.details).toEqual([]);
    expect(g.safeCount).toBe(0);
    expect(g.empty).toBe(false);
  });
  it("is empty when nothing needs listing, and flags a missing base", () => {
    const quiet = groupForDialog("c-root", [diff("c-a", "unchanged")], null, rs, {}, titleOf);
    expect(quiet.empty).toBe(true);
    const first = groupForDialog("c-root", [diff("c-a", "needs_review", { noBase: true })], null, rs, {}, titleOf);
    expect(first.noBase).toBe(true);
  });
});

import { pickFollowRoot } from "@/features/sharing/lib/followView";

describe("pickFollowRoot", () => {
  const rs2 = [row("c-root", "root", "c-root"), row("c-a", "a", "c-root"), row("d-root", "droot", "d-root", { shareRootId: "T" })];
  const views = new Map([["c-root", { updates: 0 }], ["d-root", { updates: 2 }]]);
  it("prefers the open note's own root", () => {
    expect(pickFollowRoot("c-a", rs2, views)).toBe("c-root");
  });
  it("otherwise the first root with updates, else the first root, else nothing", () => {
    expect(pickFollowRoot("plain", rs2, views)).toBe("d-root");
    expect(pickFollowRoot(null, rs2, new Map([["c-root", { updates: 0 }]]))).toBe("c-root");
    expect(pickFollowRoot(null, [], new Map())).toBeNull();
  });
});


describe("new notes inside a new folder", () => {
  const rs = [row("c-root", "root", "c-root"), row("c-a", "a", "c-root")];
  const plan = planFollowCheck(
    [{ shareRootId: "S", rows: [cp("root", 3), cp("a", 3, { parent_id: "root" }), cp("folder", 1, { parent_id: "a" }), cp("kid", 1, { parent_id: "folder" })] }],
    rs
  );
  it("counts every new note for the clone root and puts the dot on the followed note above them", () => {
    const v = buildRootViews(rs, plan, {});
    expect(v.get("c-root")).toMatchObject({ state: "updates", updates: 2, counts: { added: 2 } });
    expect([...dotRoots(rs, plan).keys()]).toEqual(["c-a"]);
  });
  it("lists every new note under the clone root in the dialog", () => {
    const g = groupForDialog("c-root", [], plan, rs, { folder: "Folder", kid: "Kid" }, (id) => id);
    expect(g.added).toEqual([
      { copyId: "folder", title: "Folder" },
      { copyId: "kid", title: "Kid" },
    ]);
  });
});

describe("dotAncestors", () => {
  const parents: Record<string, string | null> = { top: null, mid: "top", leaf: "mid", other: "top" };
  const parentOf = (id: string) => parents[id] ?? null;

  it("marks every note above a dotted note with its clone root", () => {
    const out = dotAncestors(new Map([["leaf", "R"]]), parentOf);
    expect([...out.entries()].sort()).toEqual([["mid", "R"], ["top", "R"]]);
  });

  it("leaves out a note that already has its own dot", () => {
    const out = dotAncestors(new Map([["leaf", "R"], ["mid", "R"]]), parentOf);
    expect([...out.keys()]).toEqual(["top"]);
  });

  it("a parent loop does not hang", () => {
    const loop: Record<string, string> = { a: "b", b: "a" };
    const out = dotAncestors(new Map([["a", "R"]]), (id) => loop[id] ?? null);
    expect(out.has("b")).toBe(true);
  });

  it("no dots, no ancestors", () => {
    expect(dotAncestors(new Map(), parentOf).size).toBe(0);
  });
});

describe("untrackedTops with stopped rows (T2.8)", () => {
  const forks = [{ id: "top", parentId: null, ownerId: "amy", sourceNoteId: "s-top" }, { id: "kid", parentId: "top", ownerId: "amy", sourceNoteId: "s-kid" }];
  it("a stopped clone top reads like an untracked clone, a followed one does not", () => {
    expect(untrackedTops(forks, [{ noteId: "top", state: "stopped" }, { noteId: "kid", state: "stopped" }]).map((f) => f.id)).toEqual(["top"]);
    expect(untrackedTops(forks, [{ noteId: "top", state: "following" }]).map((f) => f.id)).toEqual([]);
    expect(untrackedTops(forks, [{ noteId: "top" }]).map((f) => f.id)).toEqual([]);
  });
});
