// src/features/sharing/lib/publishDiff.test.ts
import { describe, expect, it } from "vitest";
import type { BlockMap } from "@/features/notes/lib/threeWayDiff";
import {
  copyHasOwnEdits,
  diffNoteForPublish,
  summarizeDiff,
  wouldPublishChange,
} from "@/features/sharing/lib/publishDiff";

// Flat blocks (no nesting): content is a small JSON string, the hash is the text itself.
function map(blocks: Record<string, string>): BlockMap {
  const m: BlockMap = new Map();
  for (const [id, text] of Object.entries(blocks)) {
    m.set(id, { blockId: id, content: JSON.stringify({ type: "paragraph", attrs: { blockId: id }, text }), hash: text });
  }
  return m;
}

const base = map({ a: "A", b: "B", c: "C" });

describe("diffNoteForPublish", () => {
  it("reports unchanged when all three sides match", () => {
    const s = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C" }), false);
    expect(s.status).toBe("unchanged");
    expect(wouldPublishChange(s)).toBe(false);
  });

  it("source-only edit is automatic", () => {
    const s = diffNoteForPublish(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C" }), false);
    expect(s.status).toBe("source_only");
    expect(s.fromSource).toBe(1);
    expect(s.reviewBlockIds).toEqual([]);
    expect(wouldPublishChange(s)).toBe(true);
    expect(copyHasOwnEdits(s)).toBe(false);
  });

  it("copy-only edit is kept and flagged as the copy's own", () => {
    const s = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C" }), map({ a: "A", b: "B2", c: "C" }), false);
    expect(s.status).toBe("copy_only");
    expect(s.copyOnly).toBe(1);
    expect(copyHasOwnEdits(s)).toBe(true);
    expect(wouldPublishChange(s)).toBe(false);
  });

  it("different blocks changed on each side merge without a decision", () => {
    const s = diffNoteForPublish(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C2" }), false);
    expect(s.status).toBe("both_mergeable");
    expect(s.fromSource).toBe(1);
    expect(s.copyOnly).toBe(1);
  });

  it("the same block changed differently on both sides needs review", () => {
    const s = diffNoteForPublish(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A3", b: "B", c: "C" }), false);
    expect(s.status).toBe("needs_review");
    expect(s.conflicts).toBe(1);
    expect(s.reviewBlockIds).toEqual(["a"]);
  });

  it("both sides making the same edit is nothing to do", () => {
    const s = diffNoteForPublish(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A2", b: "B", c: "C" }), false);
    expect(s.status).toBe("unchanged");
  });

  it("a new source block counts as from the source; a new copy block as the copy's", () => {
    const src = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C", d: "D" }), map({ a: "A", b: "B", c: "C" }), false);
    expect(src.status).toBe("source_only");
    expect(src.fromSource).toBe(1);
    const cp = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C", e: "E" }), false);
    expect(cp.status).toBe("copy_only");
    expect(cp.copyOnly).toBe(1);
  });

  it("a block removed from the source but still in the copy needs a choice", () => {
    const s = diffNoteForPublish(base, map({ a: "A", c: "C" }), map({ a: "A", b: "B", c: "C" }), false);
    expect(s.status).toBe("needs_review");
    expect(s.removedInSource).toBe(1);
    expect(s.reviewBlockIds).toEqual(["b"]);
  });

  it("a block the copy deleted but the source edited needs a choice", () => {
    const s = diffNoteForPublish(base, map({ a: "A", b: "B2", c: "C" }), map({ a: "A", c: "C" }), false);
    expect(s.status).toBe("needs_review");
    expect(s.copyDeletedSourceEdited).toBe(1);
  });

  it("a block the copy deleted and the source left alone is the copy's own change", () => {
    const s = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C" }), map({ a: "A", c: "C" }), false);
    expect(s.status).toBe("copy_only");
    expect(s.copyOnly).toBe(1);
  });

  it("without a base every difference needs review and hasBase is false", () => {
    const s = diffNoteForPublish(null, map({ a: "A2", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C" }), false);
    expect(s.hasBase).toBe(false);
    expect(s.status).toBe("needs_review");
    expect(s.conflicts).toBe(1);
  });

  it("without a base identical notes are still unchanged", () => {
    const s = diffNoteForPublish(null, map({ a: "A" }), map({ a: "A" }), false);
    expect(s.status).toBe("unchanged");
    expect(s.hasBase).toBe(false);
  });

  it("identical blocks with different details are listed as details_only", () => {
    const s = diffNoteForPublish(base, map({ a: "A", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C" }), true);
    expect(s.status).toBe("details_only");
    expect(wouldPublishChange(s)).toBe(true);
  });

  it("details do not hide a review item", () => {
    const s = diffNoteForPublish(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A3", b: "B", c: "C" }), true);
    expect(s.status).toBe("needs_review");
  });
});

describe("summarizeDiff", () => {
  it("handles an empty result", () => {
    const s = summarizeDiff([], true, false);
    expect(s.status).toBe("unchanged");
    expect(s.reviewBlockIds).toEqual([]);
  });
});
