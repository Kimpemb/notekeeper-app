// src/features/sharing/lib/followAddCore.test.ts
import { describe, expect, it } from "vitest";
import type { CloneSourceNote } from "@/features/sharing/lib/cloneCore";
import { collectContentRefs, planAddNotes, referencesAny, type AddRowInfo } from "@/features/sharing/lib/followAddCore";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });
const link = (id: string, label: string) => ({ type: "paragraph", content: [{ type: "noteLink", attrs: { id, label } }] });
const blockRef = (noteId: string, blockId: string) => ({ type: "paragraph", content: [{ type: "blockRef", attrs: { sourceNoteId: noteId, blockId } }] });
const sub = (noteId: string) => ({ type: "subPage", attrs: { noteId } });

const note = (id: string, parent: string | null, content: string, extra: Partial<CloneSourceNote> = {}): CloneSourceNote => ({
  id,
  title: `T-${id}`,
  content,
  parent_id: parent,
  sort_order: 0,
  tags: null,
  frontmatter: null,
  revision: 4,
  owner_id: "author",
  ...extra,
});
const row = (noteId: string, copy: string, extra: Partial<AddRowInfo> = {}): AddRowInfo => ({ noteId, sourceNoteId: copy, cloneRootId: "c-root", state: "following", ...extra });

let n = 0;
const run = (notes: CloneSourceNote[], rows: AddRowInfo[], taken: string[] = []) => {
  n = 0;
  return planAddNotes({
    notes,
    rows,
    takenBlockIds: new Set(taken),
    newNoteId: () => `new-${++n}`,
    newBlockId: () => `blk-${++n}`,
  });
};
const rows = [row("c-root", "root"), row("c-a", "a")];

describe("planAddNotes", () => {
  it("adds a note under the clone of its parent, keeps its block ids and records the fork", () => {
    const r = run([note("x", "a", doc(para("b1", "hello")), { tags: "t", frontmatter: "f" })], rows);
    expect(r.skipped).toEqual([]);
    expect(r.adds).toHaveLength(1);
    const a = r.adds[0];
    expect(a).toMatchObject({
      sourceId: "x",
      parentNewId: "c-a",
      sortOrder: null,
      title: "T-x",
      tags: "t",
      frontmatter: "f",
      forkedFromNoteId: "x",
      forkedFromOwnerId: "author",
      forkBaseRevision: 4,
      cloneRootId: "c-root",
      regenerated: false,
    });
    expect(JSON.parse(a.content).content[0].attrs.blockId).toBe("b1");
  });

  it("allocates ids first, so a link between two new notes is remapped, and a link to a cloned note too", () => {
    const r = run(
      [note("x", "a", doc(link("y", "Y"), link("a", "A"), link("elsewhere", "Gone"))), note("y", "a", doc(para("b2", "y")), { sort_order: 1 })],
      rows
    );
    const x = r.adds.find((a) => a.sourceId === "x")!;
    const y = r.adds.find((a) => a.sourceId === "y")!;
    const kids = JSON.parse(x.content).content;
    expect(kids[0].content[0].attrs.id).toBe(y.newId);
    expect(kids[1].content[0].attrs.id).toBe("c-a");
    expect(kids[2].content[0]).toMatchObject({ type: "text", text: "Gone" }); // not in the vault: plain text
  });

  it("puts a note inside a new folder under the new folder, parents before children, in the author's order", () => {
    const r = run(
      [
        note("kid2", "folder", doc(), { sort_order: 2 }),
        note("kid1", "folder", doc(), { sort_order: 1 }),
        note("folder", "a", doc(sub("kid1"), sub("kid2"))),
      ],
      rows
    );
    expect(r.adds.map((a) => a.sourceId)).toEqual(["folder", "kid1", "kid2"]);
    const folder = r.adds[0];
    expect(r.adds[1].parentNewId).toBe(folder.newId);
    expect(r.adds[2].parentNewId).toBe(folder.newId);
    expect(JSON.parse(folder.content).content.map((k: { attrs: { noteId: string } }) => k.attrs.noteId)).toEqual([r.adds[1].newId, r.adds[2].newId]);
    expect(r.adds.every((a) => a.cloneRootId === "c-root")).toBe(true);
  });

  it("takes the clone root from the parent's row", () => {
    const r = run([note("x", "d", doc())], [...rows, row("d-note", "d", { cloneRootId: "d-root" })]);
    expect(r.adds[0]).toMatchObject({ parentNewId: "d-note", cloneRootId: "d-root" });
  });

  it("skips a note whose parent is not in the vault or is no longer followed, and everything under it", () => {
    const r = run(
      [note("lost", "trashed", doc()), note("lost-kid", "lost", doc()), note("stopped-kid", "s", doc()), note("fine", "a", doc())],
      [...rows, row("c-s", "s", { state: "stopped" })]
    );
    expect(r.adds.map((a) => a.sourceId)).toEqual(["fine"]);
    expect(r.skipped.sort((p, q) => (p.copyId < q.copyId ? -1 : 1))).toEqual([
      { copyId: "lost", reason: "no_parent" },
      { copyId: "lost-kid", reason: "no_parent" },
      { copyId: "stopped-kid", reason: "no_parent" },
    ]);
  });

  it("regenerates the block ids of a note that collides with the vault and gives it no follow base", () => {
    const r = run([note("x", "a", doc(para("taken", "t"))), note("y", "a", doc(para("free", "f")), { sort_order: 1 })], rows, ["taken"]);
    const x = r.adds.find((a) => a.sourceId === "x")!;
    const y = r.adds.find((a) => a.sourceId === "y")!;
    expect(x.regenerated).toBe(true);
    expect(x.forkBaseRevision).toBeNull();
    expect(JSON.parse(x.content).content[0].attrs.blockId).not.toBe("taken");
    expect(y.regenerated).toBe(false);
    expect(y.forkBaseRevision).toBe(4);
    expect(JSON.parse(y.content).content[0].attrs.blockId).toBe("free");
  });

  it("a block reference between new notes follows the block, and one into a cloned note keeps its block id", () => {
    const r = run(
      [note("x", "a", doc(blockRef("y", "by"), blockRef("a", "ba"))), note("y", "a", doc(para("by", "y")), { sort_order: 1 })],
      rows,
      []
    );
    const x = r.adds.find((a) => a.sourceId === "x")!;
    const y = r.adds.find((a) => a.sourceId === "y")!;
    const refs = JSON.parse(x.content).content.map((k: { content: { attrs: { sourceNoteId: string; blockId: string } }[] }) => k.content[0].attrs);
    expect(refs[0]).toEqual({ sourceNoteId: y.newId, blockId: "by" });
    expect(refs[1]).toEqual({ sourceNoteId: "c-a", blockId: "ba" });
  });

  it("a block reference to a regenerated block points at the new id", () => {
    const r = run([note("x", "a", doc(blockRef("y", "by"))), note("y", "a", doc(para("by", "y")), { sort_order: 1 })], rows, ["by"]);
    const x = r.adds.find((a) => a.sourceId === "x")!;
    const y = r.adds.find((a) => a.sourceId === "y")!;
    const newBlock = JSON.parse(y.content).content[0].attrs.blockId;
    expect(newBlock).not.toBe("by");
    expect(JSON.parse(x.content).content[0].content[0].attrs.blockId).toBe(newBlock);
  });

  it("skips a note with unreadable content and what is under it, and adds the rest", () => {
    const r = run([note("bad", "a", "{not json"), note("bad-kid", "bad", doc()), note("ok", "a", doc(), { sort_order: 1 })], rows);
    expect(r.adds.map((a) => a.sourceId)).toEqual(["ok"]);
    expect(r.skipped).toEqual(expect.arrayContaining([{ copyId: "bad", reason: "bad_content" }, { copyId: "bad-kid", reason: "no_parent" }]));
  });

  it("an unknown revision still adds the note, with no follow base", () => {
    const r = run([note("x", "a", doc(para("b1", "t")), { revision: null })], rows);
    expect(r.adds[0].forkBaseRevision).toBeNull();
    expect(r.adds[0].regenerated).toBe(false);
  });
});

describe("collectContentRefs and referencesAny", () => {
  const content = doc(link("n1", "N1"), sub("n2"), blockRef("n3", "b"), { type: "bulletList", content: [{ type: "listItem", content: [link("n4", "N4")] }] });
  it("finds note links, sub-pages and block references, also nested", () => {
    const refs = collectContentRefs(content);
    expect(refs.noteIds.sort()).toEqual(["n1", "n2", "n3", "n4"]);
    expect(refs.blockRefs).toEqual([{ noteId: "n3", blockId: "b" }]);
  });
  it("says whether a content points at any of the ids, and never throws", () => {
    expect(referencesAny(content, new Set(["n4", "zzz"]))).toBe(true);
    expect(referencesAny(content, new Set(["zzz"]))).toBe(false);
    expect(referencesAny(content, new Set())).toBe(false);
    expect(referencesAny("{not json", new Set(["n1"]))).toBe(false);
  });
});
