// src/features/sharing/lib/publishSelectedCore.test.ts
import { describe, expect, it } from "vitest";
import { diffNoteRevisions, type BlockMap } from "@/features/notes/lib/threeWayDiff";
import {
  expandSelection,
  mergeCopyContent,
  revisionsForRecord,
  selectedResultLines,
} from "@/features/sharing/lib/publishSelectedCore";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });
function mapOf(json: string): BlockMap {
  const m: BlockMap = new Map();
  for (const k of (JSON.parse(json).content as { attrs: { blockId: string } }[])) {
    const content = JSON.stringify(k);
    m.set(k.attrs.blockId, { blockId: k.attrs.blockId, content, hash: content });
  }
  return m;
}
const texts = (json: string) => (JSON.parse(json).content as { content: { text: string }[] }[]).map((k) => k.content[0].text);

describe("mergeCopyContent", () => {
  const base = doc(para("a", "A"), para("b", "B"), para("c", "C"));

  it("applies source-only changes and keeps copy-only edits", () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A"), para("b", "B"), para("c", "C copy"));
    const r = mergeCopyContent(mine, theirs, diffNoteRevisions(mapOf(base), mapOf(theirs), mapOf(mine)), false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(texts(r.content)).toEqual(["A2", "B", "C copy"]);
  });
  it("adds a new source block", () => {
    const theirs = doc(para("a", "A"), para("n", "New"), para("b", "B"), para("c", "C"));
    const r = mergeCopyContent(base, theirs, diffNoteRevisions(mapOf(base), mapOf(theirs), mapOf(base)), false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(texts(r.content)).toEqual(["A", "New", "B", "C"]);
  });
  it("a block changed on both sides keeps the copy by default and takes the source on request", () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A copy"), para("b", "B"), para("c", "C"));
    const results = diffNoteRevisions(mapOf(base), mapOf(theirs), mapOf(mine));
    const keep = mergeCopyContent(mine, theirs, results, false);
    const take = mergeCopyContent(mine, theirs, results, true);
    if (!keep.ok || !take.ok) throw new Error("merge failed");
    expect(texts(keep.content)[0]).toBe("A copy");
    expect(texts(take.content)[0]).toBe("A src");
  });
  it("a block removed in the source stays unless the source is taken", () => {
    const theirs = doc(para("a", "A"), para("c", "C"));
    const results = diffNoteRevisions(mapOf(base), mapOf(theirs), mapOf(base));
    const keep = mergeCopyContent(base, theirs, results, false);
    const take = mergeCopyContent(base, theirs, results, true);
    if (!keep.ok || !take.ok) throw new Error("merge failed");
    expect(texts(keep.content)).toEqual(["A", "B", "C"]);
    expect(texts(take.content)).toEqual(["A", "C"]);
  });
  it("with no base every difference is a decision and the default keeps the copy", () => {
    const theirs = doc(para("a", "A src"), para("b", "B"));
    const mine = doc(para("a", "A copy"), para("b", "B"));
    const r = mergeCopyContent(mine, theirs, diffNoteRevisions(null, mapOf(theirs), mapOf(mine)), false);
    if (!r.ok) throw new Error("merge failed");
    expect(texts(r.content)).toEqual(["A copy", "B"]);
  });
  it("reports unreadable content", () => {
    const r = mergeCopyContent("nope", base, [], false);
    expect(r.ok).toBe(false);
  });
});

describe("expandSelection", () => {
  const notes = [
    { sourceId: "s1", copyId: "c1", parentCopyId: "root", isNew: false },
    { sourceId: "s2", copyId: "c2", parentCopyId: "c1", isNew: true },
    { sourceId: "s3", copyId: "c3", parentCopyId: "c2", isNew: true },
    { sourceId: "s4", copyId: "c4", parentCopyId: "c1", isNew: false },
  ];
  it("adds new parents of a selected new note, in plan order", () => {
    expect(expandSelection(notes, new Set(["s3"]))).toEqual(["s2", "s3"]);
  });
  it("leaves existing notes alone", () => {
    expect(expandSelection(notes, new Set(["s4"]))).toEqual(["s4"]);
  });
  it("returns nothing for an empty selection", () => {
    expect(expandSelection(notes, new Set())).toEqual([]);
  });
});

describe("revisionsForRecord (F125)", () => {
  const planned = [
    { sourceId: "s1", copyId: "c1" },
    { sourceId: "s2", copyId: "c2" },
    { sourceId: "s3", copyId: "c3" },
  ];
  it("records now for written notes and the old value for skipped ones", () => {
    const out = revisionsForRecord(
      planned,
      new Set(["c2", "c3"]),
      new Map([["s1", 5], ["s2", 7], ["s3", 9]]),
      new Map([["s2", 4]])
    );
    expect(out.get("s1")).toBe(5);
    expect(out.get("s2")).toBe(4);
    expect(out.has("s3")).toBe(false);
  });
});

describe("selectedResultLines", () => {
  it("success", () => {
    expect(selectedResultLines({ written: 1, notWritten: 0, mergeFailed: 0 })).toEqual(["Published 1 note."]);
  });
  it("busy notes", () => {
    const l = selectedResultLines({ written: 2, notWritten: 1, mergeFailed: 0 });
    expect(l[0]).toBe("Published 2 notes.");
    expect(l[1]).toContain("1 note was not written");
  });
  it("merge failure publishes nothing", () => {
    expect(selectedResultLines({ written: 0, notWritten: 0, mergeFailed: 2 })[0]).toContain("2 notes could not be merged");
  });
});
