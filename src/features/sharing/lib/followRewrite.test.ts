// src/features/sharing/lib/followRewrite.test.ts
import { describe, expect, it } from "vitest";
import { rewriteForCopy } from "@/features/sharing/lib/copyContent";
import { planClone, type CloneSourceNote } from "@/features/sharing/lib/cloneCore";
import { rewriteSourceForClone } from "@/features/sharing/lib/followRewrite";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const ref = (noteId: string, blockId: string) => ({ type: "paragraph", content: [{ type: "blockRef", attrs: { sourceNoteId: noteId, blockId } }] });
const link = (id: string, label: string) => ({ type: "paragraph", content: [{ type: "noteLink", attrs: { id, label } }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });

const noteIdMap = new Map([
  ["R", "c-R"],
  ["N", "c-N"],
]);

describe("rewriteSourceForClone", () => {
  it("keeps a block reference into a cloned note: the note id is remapped, the block id stays", () => {
    const out = JSON.parse(rewriteSourceForClone(doc(ref("N", "bN"), ref("R", "bR")), noteIdMap));
    expect(out.content[0].content[0]).toEqual({ type: "blockRef", attrs: { sourceNoteId: "c-N", blockId: "bN" } });
    expect(out.content[1].content[0].attrs).toEqual({ sourceNoteId: "c-R", blockId: "bR" });
  });

  it("keeps a picker reference (<note id>-fts-<n>) into a cloned note, with the clone's note id in the key", () => {
    const out = JSON.parse(rewriteSourceForClone(doc(ref("N", "N-fts-0")), noteIdMap));
    expect(out.content[0].content[0].attrs).toMatchObject({ sourceNoteId: "c-N", blockId: "c-N-fts-0" });
  });

  it("a block reference into a note that was not cloned still becomes the placeholder", () => {
    const out = rewriteSourceForClone(doc(ref("elsewhere", "bX")), noteIdMap);
    expect(out).toContain("[Reference to a note that is not shared]");
    expect(out).not.toContain("blockRef");
  });

  it("remaps note links and leaves block ids of ordinary blocks alone", () => {
    const out = JSON.parse(rewriteSourceForClone(doc(para("b1", "x"), link("N", "N"), link("zzz", "Gone")), noteIdMap));
    expect(out.content[0].attrs.blockId).toBe("b1");
    expect(out.content[1].content[0].attrs.id).toBe("c-N");
    expect(out.content[2].content[0]).toMatchObject({ type: "text", text: "Gone" });
  });

  it("throws on invalid JSON, like rewriteForCopy, so callers skip the note", () => {
    expect(() => rewriteSourceForClone("{not json", noteIdMap)).toThrow();
  });

  it("the old way (an empty block map) loses the reference; this is the bug it fixes", () => {
    const content = doc(ref("N", "bN"));
    const old = rewriteForCopy(content, { noteIdMap, blockIdMap: new Map() }).content;
    expect(old).toContain("[Reference to a note that is not shared]");
    expect(rewriteSourceForClone(content, noteIdMap)).toContain("blockRef");
  });

  it("gives exactly what the clone writer stored, so an unchanged source note diffs as unchanged", () => {
    const src = (id: string, parent: string | null, content: string): CloneSourceNote => ({
      id, title: id, content, parent_id: parent, sort_order: 0, tags: null, frontmatter: null, revision: 1, owner_id: "author",
    });
    const rContent = doc(para("bR", "root"), ref("N", "bN"), ref("N", "N-fts-0"), link("N", "N"));
    const nContent = doc(para("bN", "kid"));
    let k = 0;
    const plan = planClone({
      rootId: "R",
      notes: [src("R", null, rContent), src("N", "R", nContent)],
      takenBlockIds: new Set(),
      newNoteId: () => `c-${++k === 1 ? "R" : "N"}`,
      newBlockId: () => "unused",
    });
    if (!plan.ok) throw new Error("plan failed");
    const cloneR = plan.notes.find((n) => n.sourceId === "R")!;
    expect(rewriteSourceForClone(rContent, noteIdMap)).toBe(cloneR.content);
  });
});
