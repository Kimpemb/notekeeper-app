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
