// src/features/sharing/lib/mirrorDiff.test.ts
import { describe, expect, it } from "vitest";
import { batchBlockDeletes, diffMirror, isEmptyDiff, type LinkRow, type MirrorSide } from "@/features/sharing/lib/mirrorDiff";

const link = (id: string, src = "s-" + id, rev = 1): LinkRow => ({
  copy_note_id: id,
  root_copy_id: "R",
  owner_id: "u",
  source_note_id: src,
  last_published_source_revision: rev,
});
const share = { root_copy_id: "R", owner_id: "u", source_root_id: "S" };
const blk = (n: string, s: string, c: string) => ({ copy_note_id: n, source_block_id: s, copy_block_id: c });

const side = (p: Partial<MirrorSide> = {}): MirrorSide => ({ share, links: [], blocks: [], ...p });

describe("diffMirror", () => {
  it("is empty when both sides match", () => {
    const s = side({ links: [link("a")], blocks: [blk("a", "x", "y")] });
    expect(isEmptyDiff(diffMirror(s, structuredClone(s)))).toBe(true);
  });

  it("uploads everything to an empty hosted side", () => {
    const d = diffMirror(side({ links: [link("a"), link("b")], blocks: [blk("a", "x", "y")] }), side({ share: null }));
    expect(d.upsertShare).toBe(true);
    expect(d.upsertLinks.map((l) => l.copy_note_id)).toEqual(["a", "b"]);
    expect(d.upsertBlocks).toHaveLength(1);
    expect(d.deleteLinkIds).toEqual([]);
  });

  it("sends only the link whose recorded source revision changed", () => {
    const d = diffMirror(
      side({ links: [link("a", "s-a", 1), link("b", "s-b", 4)] }),
      side({ links: [link("a", "s-a", 1), link("b", "s-b", 3)] })
    );
    expect(d.upsertLinks.map((l) => l.copy_note_id)).toEqual(["b"]);
  });

  it("deletes hosted links and block rows the local side dropped", () => {
    const d = diffMirror(
      side({ links: [link("a")], blocks: [blk("a", "x", "y")] }),
      side({
        links: [link("a"), link("gone")],
        blocks: [blk("a", "x", "y"), blk("a", "old", "o"), blk("gone", "q", "r")],
      })
    );
    expect(d.deleteLinkIds).toEqual(["gone"]);
    expect(d.deleteBlocks).toEqual([
      { copy_note_id: "a", source_block_id: "old" },
      { copy_note_id: "gone", source_block_id: "q" },
    ]);
  });

  it("updates a block row whose copy id changed", () => {
    const d = diffMirror(side({ blocks: [blk("a", "x", "NEW")] }), side({ blocks: [blk("a", "x", "OLD")] }));
    expect(d.upsertBlocks).toEqual([blk("a", "x", "NEW")]);
    expect(d.deleteBlocks).toEqual([]);
  });

  it("updates the share row when the source root changed", () => {
    const d = diffMirror(side(), side({ share: { ...share, source_root_id: "OTHER" } }));
    expect(d.upsertShare).toBe(true);
  });

  it("does nothing about a share row when there is no local share", () => {
    expect(diffMirror(side({ share: null }), side()).upsertShare).toBe(false);
  });
});

describe("batchBlockDeletes", () => {
  it("groups by copy note and splits at the size limit", () => {
    const blocks = [
      { copy_note_id: "A", source_block_id: "1" },
      { copy_note_id: "B", source_block_id: "9" },
      { copy_note_id: "A", source_block_id: "2" },
      { copy_note_id: "A", source_block_id: "3" },
    ];
    expect(batchBlockDeletes(blocks, 2)).toEqual([
      { copy_note_id: "A", source_block_ids: ["1", "2"] },
      { copy_note_id: "A", source_block_ids: ["3"] },
      { copy_note_id: "B", source_block_ids: ["9"] },
    ]);
  });

  it("returns nothing for nothing", () => {
    expect(batchBlockDeletes([], 50)).toEqual([]);
  });

  it("covers every block exactly once", () => {
    const blocks = Array.from({ length: 237 }, (_, i) => ({ copy_note_id: `n${i % 3}`, source_block_id: `b${i}` }));
    const got = batchBlockDeletes(blocks, 50).flatMap((b) => b.source_block_ids.map((id) => `${b.copy_note_id}/${id}`));
    expect(got.sort()).toEqual(blocks.map((b) => `${b.copy_note_id}/${b.source_block_id}`).sort());
  });
});
