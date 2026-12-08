// src/features/sharing/lib/followMerge.test.ts
//
// Includes the four T2.0 spike findings as permanent fixtures:
//   (a) a converged edit gives no review item
//   (b) after "keep mine", rebasing base := theirs makes the second diff report zero conflicts
//       and status copy_only (REQUIRED by spec section 9)
//   (c) a later upstream edit to a different block merges and keeps the cloner's text
//   (d) rewriteForCopy with an empty block map keeps block ids and remaps note links
import { describe, expect, it } from "vitest";
import { rewriteForCopy } from "@/features/sharing/lib/copyContent";
import { blockMapFromContent } from "@/features/sharing/lib/blockMaps";
import { diffFollow } from "@/features/sharing/lib/followDiff";
import { mergeFollow, nextBase } from "@/features/sharing/lib/followMerge";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });
const texts = (json: string) => (JSON.parse(json).content as { content: { text: string }[] }[]).map((k) => k.content[0].text);

const seen = (content: string, revision: number | null = 2) => ({ content, title: "T", tags: null, frontmatter: null, revision, parentId: null });

describe("mergeFollow", () => {
  const base = doc(para("a", "A"), para("b", "B"), para("c", "C"));

  it("two upstream blocks merge and the cloner's own block is kept", async () => {
    const theirs = doc(para("a", "A2"), para("b", "B2"), para("c", "C"));
    const mine = doc(para("a", "A"), para("b", "B"), para("c", "C mine"));
    const d = diffFollow(await blockMapFromContent(base), await blockMapFromContent(theirs), await blockMapFromContent(mine), false);
    expect(d.summary.status).toBe("both_mergeable");
    const r = mergeFollow(mine, theirs, d.results, false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(texts(r.content)).toEqual(["A2", "B2", "C mine"]);
  });

  it("a conflicting block keeps mine by default and takes theirs on request", async () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    const d = diffFollow(await blockMapFromContent(base), await blockMapFromContent(theirs), await blockMapFromContent(mine), false);
    const keep = mergeFollow(mine, theirs, d.results, false);
    const take = mergeFollow(mine, theirs, d.results, true);
    if (!keep.ok || !take.ok) throw new Error("merge failed");
    expect(texts(keep.content)[0]).toBe("A mine");
    expect(texts(take.content)[0]).toBe("A src");
  });

  it("a block deleted upstream and edited here is kept by default, removed on request", async () => {
    const theirs = doc(para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A edited"), para("b", "B"), para("c", "C"));
    const d = diffFollow(await blockMapFromContent(base), await blockMapFromContent(theirs), await blockMapFromContent(mine), false);
    const keep = mergeFollow(mine, theirs, d.results, false);
    const take = mergeFollow(mine, theirs, d.results, true);
    if (!keep.ok || !take.ok) throw new Error("merge failed");
    expect(texts(keep.content)).toEqual(["A edited", "B", "C"]);
    expect(texts(take.content)).toEqual(["B", "C"]);
  });
});

describe("spike findings", () => {
  const base = doc(para("a", "A"), para("b", "B"), para("c", "C"));

  it("(a) a converged edit gives no review item", async () => {
    const both = doc(para("a", "A2"), para("b", "B"), para("c", "C"));
    const d = diffFollow(await blockMapFromContent(base), await blockMapFromContent(both), await blockMapFromContent(both), false);
    expect(d.summary.reviewBlockIds).toEqual([]);
    expect(d.summary.conflicts).toBe(0);
  });

  it("(b) after keep mine, base := theirs makes the second diff clean (copy_only, zero conflicts)", async () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));

    // First check: a real conflict.
    const first = diffFollow(await blockMapFromContent(base), await blockMapFromContent(theirs), await blockMapFromContent(mine), false);
    expect(first.summary.status).toBe("needs_review");

    // The person chooses keep mine; the update writes the merge and moves the base up.
    const merged = mergeFollow(mine, theirs, first.results, false);
    if (!merged.ok) throw new Error("merge failed");
    expect(texts(merged.content)[0]).toBe("A mine");
    const rebased = nextBase(seen(theirs, 5));
    if (!rebased) throw new Error("no base");
    expect(rebased.baseContent).toBe(theirs);
    expect(rebased.baseCopyRevision).toBe(5);
    expect(rebased.forkBaseRevision).toBe(5);

    // Second check, nothing new upstream: base is what was just seen.
    const second = diffFollow(await blockMapFromContent(rebased.baseContent), await blockMapFromContent(theirs), await blockMapFromContent(merged.content), false);
    expect(second.summary.conflicts).toBe(0);
    expect(second.summary.reviewBlockIds).toEqual([]);
    expect(second.summary.status).toBe("copy_only");
  });

  it("(b) without the rebase the same conflict comes back (why the base must move)", async () => {
    const theirs = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    const again = diffFollow(await blockMapFromContent(base), await blockMapFromContent(theirs), await blockMapFromContent(mine), false);
    expect(again.summary.status).toBe("needs_review");
  });

  it("(c) a later upstream edit to a different block merges and keeps the cloner's text", async () => {
    const theirs1 = doc(para("a", "A src"), para("b", "B"), para("c", "C"));
    const mine = doc(para("a", "A mine"), para("b", "B"), para("c", "C"));
    const rebased = nextBase(seen(theirs1, 5));
    if (!rebased) throw new Error("no base");

    const theirs2 = doc(para("a", "A src"), para("b", "B upstream"), para("c", "C"));
    const d = diffFollow(await blockMapFromContent(rebased.baseContent), await blockMapFromContent(theirs2), await blockMapFromContent(mine), false);
    expect(d.summary.status).toBe("both_mergeable");
    const r = mergeFollow(mine, theirs2, d.results, false);
    expect(r.ok).toBe(true);
    if (r.ok) expect(texts(r.content)).toEqual(["A mine", "B upstream", "C"]);
  });

  it("(d) rewriteForCopy with an empty block map keeps block ids and remaps note links", () => {
    const withLink = doc(
      para("a", "text"),
      { type: "paragraph", attrs: { blockId: "link-block" }, content: [{ type: "noteLink", attrs: { id: "copy-2", label: "Other" } }] }
    );
    const out = rewriteForCopy(withLink, {
      noteIdMap: new Map([["copy-2", "clone-2"]]),
      blockIdMap: new Map(),
    }).content;
    const parsed = JSON.parse(out);
    expect(parsed.content.map((n: { attrs: { blockId: string } }) => n.attrs.blockId)).toEqual(["a", "link-block"]);
    expect(parsed.content[1].content[0].attrs.id).toBe("clone-2");
  });
});

describe("nextBase", () => {
  it("copies what was just seen and keeps the synced column equal", () => {
    const b = nextBase({ content: "{}", title: "New", tags: "x", frontmatter: "{\"k\":1}", revision: 9, parentId: "p" });
    expect(b).toEqual({
      baseContent: "{}",
      baseTitle: "New",
      baseTags: "x",
      baseFrontmatter: "{\"k\":1}",
      baseCopyRevision: 9,
      forkBaseRevision: 9,
      seenParentId: "p",
    });
  });
  it("gives nothing when the revision is unknown (keep the old base)", () => {
    expect(nextBase(seen("{}", null))).toBeNull();
  });
});
