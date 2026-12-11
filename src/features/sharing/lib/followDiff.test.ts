// src/features/sharing/lib/followDiff.test.ts
import { describe, expect, it } from "vitest";
import type { BlockMap } from "@/features/notes/lib/threeWayDiff";
import {
  applyDetails,
  decideDetails,
  decideField,
  detailsDiffer,
  detailsNeedDecision,
  diffFollow,
  followAction,
  isClearable,
  isSafeUpdate,
  type NoteDetails,
} from "@/features/sharing/lib/followDiff";

// Flat blocks: the hash is the text itself.
function map(blocks: Record<string, string>): BlockMap {
  const m: BlockMap = new Map();
  for (const [id, text] of Object.entries(blocks)) {
    m.set(id, { blockId: id, content: JSON.stringify({ type: "paragraph", attrs: { blockId: id }, text }), hash: text });
  }
  return m;
}
const base = map({ a: "A", b: "B", c: "C" });
const same = () => map({ a: "A", b: "B", c: "C" });

describe("diffFollow: each status", () => {
  it("unchanged", () => {
    const d = diffFollow(base, same(), same(), false);
    expect(d.summary.status).toBe("unchanged");
    expect(followAction(d.summary.status)).toBe("nothing");
  });
  it("source_only: Updated in the source", () => {
    const d = diffFollow(base, map({ a: "A2", b: "B", c: "C" }), same(), false);
    expect(d.summary.status).toBe("source_only");
    expect(d.summary.fromSource).toBe(1);
    expect(followAction(d.summary.status)).toBe("apply");
    expect(isSafeUpdate(d.summary)).toBe(true);
  });
  it("copy_only: You changed this, nothing to update", () => {
    const d = diffFollow(base, same(), map({ a: "A", b: "B2", c: "C" }), false);
    expect(d.summary.status).toBe("copy_only");
    expect(followAction(d.summary.status)).toBe("keep");
    expect(isSafeUpdate(d.summary)).toBe(false);
  });
  it("both_mergeable: different blocks changed in each place", () => {
    const d = diffFollow(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A", b: "B", c: "C2" }), false);
    expect(d.summary.status).toBe("both_mergeable");
    expect(isSafeUpdate(d.summary)).toBe(true);
  });
  it("needs_review: the same block changed differently", () => {
    const d = diffFollow(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A3", b: "B", c: "C" }), false);
    expect(d.summary.status).toBe("needs_review");
    expect(d.summary.reviewBlockIds).toEqual(["a"]);
    expect(followAction(d.summary.status)).toBe("decide");
    expect(isSafeUpdate(d.summary)).toBe(false);
  });
  it("details_only when only title or tags differ", () => {
    const d = diffFollow(base, same(), same(), true);
    expect(d.summary.status).toBe("details_only");
    expect(followAction(d.summary.status)).toBe("details");
  });
  it("a block deleted upstream and edited here needs a decision", () => {
    const d = diffFollow(base, map({ b: "B", c: "C" }), map({ a: "A edited", b: "B", c: "C" }), false);
    expect(d.summary.status).toBe("needs_review");
    expect(d.summary.removedInSource).toBe(1);
  });
});

describe("diffFollow: no base", () => {
  it("every difference is a decision (never guess)", () => {
    const d = diffFollow(null, map({ a: "A2", b: "B" }), map({ a: "A", b: "B" }), false);
    expect(d.summary.hasBase).toBe(false);
    expect(d.summary.status).toBe("needs_review");
    expect(d.summary.reviewBlockIds).toContain("a");
  });
  it("identical sides are still unchanged", () => {
    expect(diffFollow(null, same(), same(), false).summary.status).toBe("unchanged");
  });
});

describe("diffFollow: converged edit", () => {
  it("the same edit on both sides is not a conflict and gives no review item", () => {
    const d = diffFollow(base, map({ a: "A2", b: "B", c: "C" }), map({ a: "A2", b: "B", c: "C" }), false);
    expect(d.summary.reviewBlockIds).toEqual([]);
    expect(d.summary.conflicts).toBe(0);
    expect(d.summary.status).toBe("unchanged");
  });
});

const D = (title: string, tags: string | null = null, frontmatter: string | null = null): NoteDetails => ({ title, tags, frontmatter });

describe("details rules (spec 4.10)", () => {
  it("takes upstream only when the clone still has the base value", () => {
    expect(decideField("T", "T2", "T", true)).toBe("take_theirs");
    expect(decideField("T", "T", "T mine", true)).toBe("keep_mine");
    expect(decideField("T", "T2", "T mine", true)).toBe("keep_mine");
    expect(decideField("T", "T2", "T2", true)).toBe("same");
  });
  it("with no base a difference is a decision", () => {
    expect(decideField(undefined, "T2", "T", false)).toBe("decide");
    expect(decideField(undefined, "T", "T", false)).toBe("same");
  });
  it("null and empty tags are the same thing", () => {
    expect(decideField(null, "", null, true)).toBe("same");
    expect(decideField("", null, "", true)).toBe("same");
  });
  it("decides each field on its own and applies the choice", () => {
    const base0 = D("Plan", "a", null);
    const theirs = D("Plan v2", "a,b", "{\"x\":1}");
    const mine = D("Plan", "mine", null);
    const d = decideDetails(base0, theirs, mine);
    expect(d).toEqual({ title: "take_theirs", tags: "keep_mine", frontmatter: "take_theirs" });
    expect(detailsDiffer(d)).toBe(true);
    expect(detailsNeedDecision(d)).toBe(false);
    expect(applyDetails(d, theirs, mine)).toEqual(D("Plan v2", "mine", "{\"x\":1}"));
  });
  it("decide keeps mine unless the source is taken", () => {
    const d = decideDetails(null, D("Theirs"), D("Mine"));
    expect(detailsNeedDecision(d)).toBe(true);
    expect(applyDetails(d, D("Theirs"), D("Mine")).title).toBe("Mine");
    expect(applyDetails(d, D("Theirs"), D("Mine"), true).title).toBe("Theirs");
  });
  it("nothing to write when nothing differs or the clone's own edit stands", () => {
    expect(detailsDiffer(decideDetails(D("A"), D("A"), D("A")))).toBe(false);
    expect(detailsDiffer(decideDetails(D("A"), D("A"), D("Mine")))).toBe(false);
  });
});

describe("isSafeUpdate with details", () => {
  it("a note with a detail decision is not safe, one with a plain detail change is", () => {
    const s = diffFollow(base, same(), same(), true).summary;
    expect(isSafeUpdate(s, decideDetails(D("A"), D("B"), D("A")))).toBe(true);
    expect(isSafeUpdate(s, decideDetails(null, D("B"), D("A")))).toBe(false);
    expect(isSafeUpdate(s)).toBe(false);
  });
  it("a content change plus a detail decision is not safe", () => {
    const s = diffFollow(base, map({ a: "A2", b: "B", c: "C" }), same(), false).summary;
    expect(isSafeUpdate(s, decideDetails(null, D("B"), D("A")))).toBe(false);
  });
});

describe("isClearable (T2.6b)", () => {
  const sum = (status: Parameters<typeof followAction>[0]) => ({ status, hasBase: true, fromSource: 0, copyOnly: 0, conflicts: 0, removedInSource: 0, copyDeletedSourceEdited: 0, reviewBlockIds: [] });
  const same = { title: "same", tags: "same", frontmatter: "same" } as const;
  it("is true when nothing needs applying or asking", () => {
    expect(isClearable(sum("unchanged"), same)).toBe(true);
    expect(isClearable(sum("copy_only"), same)).toBe(true);
    expect(isClearable(sum("copy_only"), { ...same, title: "keep_mine" })).toBe(true);
  });
  it("is false when the source has something to apply, or a detail to take or decide", () => {
    expect(isClearable(sum("source_only"), same)).toBe(false);
    expect(isClearable(sum("both_mergeable"), same)).toBe(false);
    expect(isClearable(sum("needs_review"), same)).toBe(false);
    expect(isClearable(sum("details_only"), { ...same, title: "take_theirs" })).toBe(false);
    expect(isClearable(sum("copy_only"), { ...same, tags: "decide" })).toBe(false);
  });
});

