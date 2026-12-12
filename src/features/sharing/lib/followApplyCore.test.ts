// src/features/sharing/lib/followApplyCore.test.ts
import { describe, expect, it } from "vitest";
import { planApplyNote, type ApplyNoteInput } from "@/features/sharing/lib/followApplyCore";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });
const texts = (json: string) => (JSON.parse(json).content as { content: { text: string }[] }[]).map((k) => k.content[0].text);
const d = (title = "T", tags: string | null = null, frontmatter: string | null = null) => ({ title, tags, frontmatter });

const BASE = doc(para("a", "A"), para("b", "B"), para("c", "C"));

function input(over: { base?: string | null; theirs: string; mine: string; theirsD?: ReturnType<typeof d>; mineD?: ReturnType<typeof d>; baseD?: ReturnType<typeof d>; rev?: number | null }): ApplyNoteInput {
  return {
    base: over.base === null ? null : { content: over.base ?? BASE, details: over.baseD ?? d() },
    theirs: { content: over.theirs, details: over.theirsD ?? d(), revision: over.rev === undefined ? 3 : over.rev, parentId: "P" },
    mine: { content: over.mine, details: over.mineD ?? d() },
  };
}

describe("planApplyNote", () => {
  it("upstream-only change: writes the merged content and moves the base to theirs", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const p = await planApplyNote(input({ theirs, mine: BASE }));
    expect(p.kind).toBe("write");
    if (p.kind !== "write") return;
    expect(texts(p.content as string)).toEqual(["A2", "B", "C"]);
    expect(p.details).toEqual({});
    expect(p.base?.baseContent).toBe(theirs);
    expect(p.base?.baseCopyRevision).toBe(3);
    expect(p.base?.forkBaseRevision).toBe(3);
    expect(p.base?.seenParentId).toBe("P");
  });

  it("two upstream blocks and an own block in a third: all three changes are in the result", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B2"), para("c", "C"));
    const mine = doc(para("a", "A"), para("b", "B"), para("c", "C mine"));
    const p = await planApplyNote(input({ theirs, mine }));
    expect(p.kind).toBe("write");
    if (p.kind === "write") expect(texts(p.content as string)).toEqual(["A2", "B2", "C mine"]);
  });

  it("a block changed in both places needs a decision and nothing is rebased", async () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    expect((await planApplyNote(input({ theirs, mine }))).kind).toBe("needs_decision");
  });

  it("a block deleted upstream and edited here needs a decision", async () => {
    const theirs = doc(para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A edited"), para("b", "B"), para("c", "C"));
    expect((await planApplyNote(input({ theirs, mine }))).kind).toBe("needs_decision");
  });

  it("no stored base: a difference is a decision, never guessed", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    expect((await planApplyNote(input({ base: null, theirs, mine: BASE }))).kind).toBe("needs_decision");
  });

  it("a converged edit (both made the same change): nothing to write, base moves up", async () => {
    const same = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const p = await planApplyNote(input({ theirs: same, mine: same }));
    expect(p.kind).toBe("rebase_only");
    if (p.kind === "rebase_only") expect(p.base?.baseContent).toBe(same);
  });

  it("only the clone changed: nothing to write, base moves up (keep mine is remembered)", async () => {
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    const p = await planApplyNote(input({ theirs: BASE, mine }));
    expect(p.kind).toBe("rebase_only");
  });

  it("a title changed upstream and not here: the title is taken, content untouched", async () => {
    const p = await planApplyNote(input({ theirs: BASE, mine: BASE, theirsD: d("New title") }));
    expect(p.kind).toBe("write");
    if (p.kind === "write") {
      expect(p.content).toBeUndefined();
      expect(p.details).toEqual({ title: "New title" });
    }
  });

  it("a title changed in both places needs no decision: mine is kept and nothing is written", async () => {
    const p = await planApplyNote(input({ theirs: BASE, mine: BASE, theirsD: d("Theirs"), mineD: d("Mine") }));
    expect(p.kind).toBe("rebase_only");
  });

  it("with no base a title difference is a decision", async () => {
    const p = await planApplyNote(input({ base: null, theirs: BASE, mine: BASE, theirsD: d("Theirs"), mineD: d("Mine") }));
    expect(p.kind).toBe("needs_decision");
  });

  it("an unknown revision still writes but gives no new base", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const p = await planApplyNote(input({ theirs, mine: BASE, rev: null }));
    expect(p.kind).toBe("write");
    if (p.kind === "write") expect(p.base).toBeNull();
  });

  it("after a write, the same upstream state gives nothing to do (second check is clean)", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const first = await planApplyNote(input({ theirs, mine: BASE }));
    if (first.kind !== "write") throw new Error("expected write");
    const next = await planApplyNote({
      base: { content: first.base!.baseContent, details: d() },
      theirs: { content: theirs, details: d(), revision: 3, parentId: "P" },
      mine: { content: first.content as string, details: d() },
    });
    expect(next.kind).toBe("rebase_only");
  });
});

describe("planApplyNote with a choice (T2.6)", () => {
  const conflict = { theirs: doc(para("a", "A"), para("b", "B src"), para("c", "C")), mine: doc(para("a", "A"), para("b", "B mine"), para("c", "C")) };
  const conflictPlus = { theirs: doc(para("a", "A2"), para("b", "B src"), para("c", "C")), mine: doc(para("a", "A"), para("b", "B mine"), para("c", "C")) };

  it("without a choice a conflict is still left alone", async () => {
    expect((await planApplyNote(input(conflict))).kind).toBe("needs_decision");
  });

  it("keep mine on a lone conflict: nothing is written and the base moves up", async () => {
    const p = await planApplyNote(input(conflict), "keep_mine");
    expect(p.kind).toBe("rebase_only");
    if (p.kind !== "rebase_only") return;
    expect(p.decided).toBe(true);
    expect(p.base?.baseContent).toBe(conflict.theirs);
  });

  it("keep mine remembered: the next plan against the moved base has nothing to decide", async () => {
    const p = await planApplyNote(input({ ...conflict, base: conflict.theirs }));
    expect(p.kind).toBe("rebase_only");
    if (p.kind === "rebase_only") expect(p.decided).toBe(false);
  });

  it("take the source: the conflicting block is replaced and the base moves up", async () => {
    const p = await planApplyNote(input(conflict), "take_source");
    expect(p.kind).toBe("write");
    if (p.kind !== "write") return;
    expect(texts(p.content as string)).toEqual(["A", "B src", "C"]);
    expect(p.decided).toBe(true);
    expect(p.base?.baseContent).toBe(conflict.theirs);
  });

  it("keep mine still takes the non-overlapping upstream block", async () => {
    const p = await planApplyNote(input(conflictPlus), "keep_mine");
    expect(p.kind).toBe("write");
    if (p.kind === "write") expect(texts(p.content as string)).toEqual(["A2", "B mine", "C"]);
  });

  it("take the source restores a block the clone removed and the source edited", async () => {
    const theirs = doc(para("a", "A"), para("b", "B edited"), para("c", "C"));
    const mine = doc(para("a", "A"), para("c", "C"));
    const keep = await planApplyNote(input({ theirs, mine }), "keep_mine");
    expect(keep.kind).toBe("rebase_only");
    const take = await planApplyNote(input({ theirs, mine }), "take_source");
    expect(take.kind).toBe("write");
    if (take.kind === "write") expect(texts(take.content as string)).toEqual(["A", "B edited", "C"]);
  });

  it("take the source removes a block the source deleted", async () => {
    const theirs = doc(para("a", "A"), para("c", "C"));
    const mine = doc(para("a", "A"), para("b", "B mine"), para("c", "C"));
    const take = await planApplyNote(input({ theirs, mine }), "take_source");
    expect(take.kind).toBe("write");
    if (take.kind === "write") expect(texts(take.content as string)).toEqual(["A", "C"]);
  });

  it("no stored base: both choices settle the note and set the base", async () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    const keep = await planApplyNote(input({ base: null, theirs, mine }), "keep_mine");
    expect(keep.kind).toBe("rebase_only");
    if (keep.kind === "rebase_only") expect(keep.base?.baseContent).toBe(theirs);
    const take = await planApplyNote(input({ base: null, theirs, mine }), "take_source");
    expect(take.kind).toBe("write");
    if (take.kind === "write") expect(texts(take.content as string)).toEqual(["A src", "B", "C"]);
  });

  it("no stored base and a title difference: the choice answers the title too", async () => {
    const same = doc(para("a", "A"));
    const keep = await planApplyNote(input({ base: null, theirs: same, mine: same, theirsD: d("Src title"), mineD: d("My title") }), "keep_mine");
    expect(keep.kind).toBe("rebase_only");
    const take = await planApplyNote(input({ base: null, theirs: same, mine: same, theirsD: d("Src title"), mineD: d("My title") }), "take_source");
    expect(take.kind).toBe("write");
    if (take.kind === "write") expect(take.details).toEqual({ title: "Src title" });
  });

  it("a choice for a note that no longer needs one changes nothing extra", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const p = await planApplyNote(input({ theirs, mine: BASE }), "take_source");
    expect(p.kind).toBe("write");
    if (p.kind === "write") {
      expect(texts(p.content as string)).toEqual(["A2", "B", "C"]);
      expect(p.decided).toBe(false);
    }
  });

  it("an unknown revision: a decided note gets no new base", async () => {
    const p = await planApplyNote(input({ ...conflict, rev: null }), "keep_mine");
    expect(p.kind).toBe("rebase_only");
    if (p.kind === "rebase_only") expect(p.base).toBeNull();
  });

  describe("untouched clone takes the source exactly", () => {
    const ref = { type: "blockRef", attrs: { sourceNoteId: "n1", blockId: "n1-fts-0", snapshot: "x" } };
    const placeholder = { type: "paragraph", content: [{ type: "text", text: "[Reference to a note that is not shared]" }] };

    it("old placeholder is replaced by the reference, no stray line, same order", async () => {
      const base = doc(para("a", "A"), placeholder, para("c", "C"));
      const theirs = doc(para("a", "A"), ref, para("c", "C2"));
      const p = await planApplyNote(input({ base, theirs, mine: base }));
      expect(p.kind).toBe("write");
      if (p.kind === "write") expect(p.content).toBe(theirs);
    });

    it("a change that only touches nodes without block ids is still applied", async () => {
      const base = doc(para("a", "A"), para("c", "C"));
      const theirs = doc(para("a", "A"), ref, para("c", "C"));
      const p = await planApplyNote(input({ base, theirs, mine: base }));
      expect(p.kind).toBe("write");
      if (p.kind === "write") expect(p.content).toBe(theirs);
    });

    it("the clone has its own edit: the block merge is used, the edit is kept", async () => {
      const base = doc(para("a", "A"), para("c", "C"));
      const theirs = doc(para("a", "A2"), para("c", "C"));
      const mine = doc(para("a", "A"), para("c", "C mine"));
      const p = await planApplyNote(input({ base, theirs, mine }));
      expect(p.kind).toBe("write");
      if (p.kind === "write") expect(texts(p.content as string)).toEqual(["A2", "C mine"]);
    });

    it("no stored base: never taken wholesale", async () => {
      const theirs = doc(para("a", "A2"), para("c", "C"));
      expect((await planApplyNote(input({ base: null, theirs, mine: doc(para("a", "A"), para("c", "C")) }))).kind).toBe("needs_decision");
    });
  });
});

