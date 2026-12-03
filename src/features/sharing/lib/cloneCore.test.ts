import { describe, expect, it } from "vitest";
import {
  collectCloneBlockIds,
  planClone,
  subtreeIds,
  type CloneSourceNote,
} from "@/features/sharing/lib/cloneCore";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";
import { cloneDone, cloneIndexing, cloneSummary } from "@/features/sharing/lib/cloneText";

const doc = (...nodes: unknown[]) => JSON.stringify({ type: "doc", content: nodes });
const para = (blockId: string, text: string) => ({
  type: "paragraph",
  attrs: { blockId },
  content: [{ type: "text", text }],
});

function note(id: string, parent: string | null, sort: number, content: string, rev = 3): CloneSourceNote {
  return {
    id,
    title: `T-${id}`,
    content,
    parent_id: parent,
    sort_order: sort,
    tags: null,
    frontmatter: null,
    revision: rev,
    owner_id: "author",
  };
}

function counters() {
  let n = 0;
  let b = 0;
  return { newNoteId: () => `n${++n}`, newBlockId: () => `nb${++b}` };
}

const link = (id: string) => ({ type: "noteLink", attrs: { id, label: "L" } });

const shared = (): CloneSourceNote[] => [
  note("r", null, 0, doc(para("b1", "root"), { type: "paragraph", content: [link("c")] })),
  note("c", "r", 1, doc(para("b2", "child"), { type: "paragraph", content: [link("outside")] })),
  note("a", "r", 0, doc(para("b3", "first child"))),
  note("g", "c", 0, doc(para("b4", "grandchild"))),
];

describe("subtreeIds", () => {
  const tree: TreeNode = {
    id: "r",
    title: "R",
    children: [
      { id: "a", title: "A", children: [] },
      { id: "c", title: "C", children: [{ id: "g", title: "G", children: [] }] },
    ],
  };
  it("returns the note and everything under it, parents first", () => {
    expect(subtreeIds(tree, "r")).toEqual(["r", "a", "c", "g"]);
    expect(subtreeIds(tree, "c")).toEqual(["c", "g"]);
  });
  it("returns nothing for an unknown id or no tree", () => {
    expect(subtreeIds(tree, "zzz")).toEqual([]);
    expect(subtreeIds(null, "r")).toEqual([]);
  });
});

describe("planClone", () => {
  it("gives new ids, nests correctly and puts the root at the top level", () => {
    const r = planClone({ rootId: "r", notes: shared(), takenBlockIds: new Set(), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    expect(r.notes.map((n) => n.sourceId)).toEqual(["r", "a", "c", "g"]);
    const byS = new Map(r.notes.map((n) => [n.sourceId, n]));
    expect(byS.get("r")?.parentNewId).toBeNull();
    expect(byS.get("r")?.sortOrder).toBeNull();
    expect(byS.get("a")?.parentNewId).toBe(byS.get("r")?.newId);
    expect(byS.get("g")?.parentNewId).toBe(byS.get("c")?.newId);
    expect(new Set(r.notes.map((n) => n.newId)).size).toBe(4);
    expect(r.rootNewId).toBe(byS.get("r")?.newId);
  });

  it("remaps internal links and flattens links to notes outside the clone", () => {
    const r = planClone({ rootId: "r", notes: shared(), takenBlockIds: new Set(), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    const byS = new Map(r.notes.map((n) => [n.sourceId, n]));
    expect(byS.get("r")?.content).toContain(`"id":"${byS.get("c")?.newId}"`);
    expect(byS.get("c")?.content).not.toContain("noteLink");
    expect(byS.get("c")?.content).toContain('"text":"L"');
  });

  it("cloning a sub-tree makes its top the root and flattens links to the rest of the share", () => {
    const r = planClone({ rootId: "c", notes: shared(), takenBlockIds: new Set(), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    expect(r.notes.map((n) => n.sourceId)).toEqual(["c", "g"]);
    expect(r.notes[0].parentNewId).toBeNull();
  });

  it("keeps block ids and records fork provenance and base revision when nothing collides", () => {
    const r = planClone({ rootId: "r", notes: shared(), takenBlockIds: new Set(["unrelated"]), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    expect(r.regenerated).toBe(false);
    expect(r.notes[0].content).toContain('"blockId":"b1"');
    expect(r.notes[0].forkedFromNoteId).toBe("r");
    expect(r.notes[0].forkedFromOwnerId).toBe("author");
    expect(r.notes[0].forkBaseRevision).toBe(3);
  });

  it("regenerates ALL block ids and drops the base revision when any block id is taken", () => {
    const r = planClone({ rootId: "r", notes: shared(), takenBlockIds: new Set(["b3"]), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    expect(r.regenerated).toBe(true);
    for (const n of r.notes) {
      expect(n.content).not.toMatch(/"blockId":"b[1-4]"/);
      expect(n.forkBaseRevision).toBeNull();
      expect(n.forkedFromNoteId).toBe(n.sourceId);
    }
    expect(r.notes[0].content).toContain('"blockId":"nb');
  });

  it("is deterministic about sibling order (sort_order, then id)", () => {
    const r = planClone({ rootId: "r", notes: shared(), takenBlockIds: new Set(), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    const a = r.notes.find((n) => n.sourceId === "a");
    const c = r.notes.find((n) => n.sourceId === "c");
    expect(a?.sortOrder).toBe(0);
    expect(c?.sortOrder).toBe(1);
  });

  it("reports a missing root, bad content and too many notes without writing anything", () => {
    expect(planClone({ rootId: "zzz", notes: shared(), takenBlockIds: new Set(), ...counters() })).toEqual({
      ok: false,
      reason: "root_missing",
    });
    const bad = [note("r", null, 0, "not json")];
    const r = planClone({ rootId: "r", notes: bad, takenBlockIds: new Set(), ...counters() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("bad_content");
    const many = [note("r", null, 0, doc())];
    for (let i = 0; i < 1001; i++) many.push(note(`x${i}`, "r", i, doc()));
    const big = planClone({ rootId: "r", notes: many, takenBlockIds: new Set(), ...counters() });
    expect(big).toEqual({ ok: false, reason: "too_many_notes" });
  });

  it("ignores notes that are not under the root", () => {
    const r = planClone({ rootId: "c", notes: shared(), takenBlockIds: new Set(["b1"]), ...counters() });
    if (!r.ok) throw new Error("expected ok");
    expect(r.regenerated).toBe(false);
  });
});

describe("collectCloneBlockIds", () => {
  it("lists block ids once and skips invalid content", () => {
    const ids = collectCloneBlockIds([note("x", null, 0, doc(para("q", "a"), para("q", "b"))), note("y", null, 0, "nope")]);
    expect(ids).toEqual(["q"]);
  });
});

describe("clone wording", () => {
  it("uses singular and plural", () => {
    expect(cloneSummary(1)).toBe("This copies 1 note into your vault, at the top level.");
    expect(cloneSummary(12)).toContain("(12 notes)");
    expect(cloneIndexing(1)).toBe("Your AI settings will index 1 note.");
    expect(cloneDone(50)).toBe("Cloned 50 notes.");
  });
});
