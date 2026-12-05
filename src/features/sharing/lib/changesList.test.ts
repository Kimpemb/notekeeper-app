// src/features/sharing/lib/changesList.test.ts
import { describe, expect, it } from "vitest";
import {
  blockLines,
  blockText,
  buildChangeRow,
  buildChangeRows,
  changesSummaryLine,
  countWouldPublish,
  NO_BASE_LINE,
  type ChangeInput,
} from "@/features/sharing/lib/changesList";
import type { NoteDiffSummary } from "@/features/sharing/lib/publishDiff";

function sum(p: Partial<NoteDiffSummary>): NoteDiffSummary {
  return {
    status: "unchanged", hasBase: true, fromSource: 0, copyOnly: 0, conflicts: 0,
    removedInSource: 0, copyDeletedSourceEdited: 0, reviewBlockIds: [], ...p,
  };
}
const ex = (key: string, p: Partial<NoteDiffSummary>): ChangeInput => ({ key, title: key, kind: "existing", summary: sum(p) });

describe("buildChangeRow", () => {
  it("shows nothing for an unchanged note", () => {
    expect(buildChangeRow(ex("a", {}))).toBeNull();
    expect(buildChangeRow({ key: "a", title: "a", kind: "existing", summary: null })).toBeNull();
  });
  it("describes a new and a removed source", () => {
    const n = buildChangeRow({ key: "n", title: "N", kind: "new", summary: null })!;
    expect(n.headline).toBe("New in the source");
    const r = buildChangeRow({ key: "r", title: "R", kind: "removed", summary: null })!;
    expect(r.headline).toBe("Removed from the source");
    expect(r.details).toEqual([
      "Publish all changes would remove it from the copy.",
      "Publish selected leaves it in the copy.",
    ]);
  });
  it("source only", () => {
    const r = buildChangeRow(ex("a", { status: "source_only", fromSource: 2 }))!;
    expect(r.headline).toBe("Source changed");
    expect(r.details).toEqual(["2 blocks changed in the source"]);
    expect(r.overwritesCopyEdits).toBe(false);
    expect(r.needsReview).toBe(false);
  });
  it("copy only warns that Publish all would overwrite", () => {
    const r = buildChangeRow(ex("a", { status: "copy_only", copyOnly: 1 }))!;
    expect(r.headline).toBe("Your copy has its own edits");
    expect(r.details).toEqual(["1 block edited only in the copy"]);
    expect(r.overwritesCopyEdits).toBe(true);
  });
  it("both mergeable", () => {
    const r = buildChangeRow(ex("a", { status: "both_mergeable", fromSource: 1, copyOnly: 1 }))!;
    expect(r.headline).toContain("Source changed");
    expect(r.overwritesCopyEdits).toBe(true);
  });
  it("needs review lists every kind of review block", () => {
    const r = buildChangeRow(
      ex("a", { status: "needs_review", conflicts: 1, removedInSource: 2, copyDeletedSourceEdited: 1, reviewBlockIds: ["x", "y", "z", "w"] })
    )!;
    expect(r.needsReview).toBe(true);
    expect(r.tone).toBe("review");
    expect(r.details).toContain("1 block changed on both sides");
    expect(r.details).toContain("2 blocks removed in the source but still in the copy");
    expect(r.details).toContain("1 block deleted in the copy but edited in the source");
    expect(r.overwritesCopyEdits).toBe(true);
  });
  it("details only", () => {
    const r = buildChangeRow(ex("a", { status: "details_only" }))!;
    expect(r.headline).toBe("Details changed");
    expect(r.details).toEqual(["Title, tags or position differ."]);
  });
  it("adds the no-base line when there is no base", () => {
    const r = buildChangeRow(ex("a", { status: "needs_review", hasBase: false, conflicts: 1, reviewBlockIds: ["x"] }))!;
    expect(r.details).toContain(NO_BASE_LINE);
  });
});

describe("selectable (M8.3)", () => {
  it("new notes and notes with source changes can be published; copy-only and removed cannot", () => {
    expect(buildChangeRow({ key: "n", title: "n", kind: "new", summary: null })!.selectable).toBe(true);
    expect(buildChangeRow({ key: "r", title: "r", kind: "removed", summary: null })!.selectable).toBe(false);
    expect(buildChangeRow(ex("a", { status: "source_only", fromSource: 1 }))!.selectable).toBe(true);
    expect(buildChangeRow(ex("b", { status: "copy_only", copyOnly: 1 }))!.selectable).toBe(false);
    expect(buildChangeRow(ex("c", { status: "needs_review", conflicts: 1, reviewBlockIds: ["x"] }))!.selectable).toBe(true);
  });
});

describe("buildChangeRows", () => {
  it("drops unchanged notes and puts review first, keeping tree order otherwise", () => {
    const rows = buildChangeRows([
      ex("a", { status: "source_only", fromSource: 1 }),
      ex("b", {}),
      ex("c", { status: "needs_review", conflicts: 1, reviewBlockIds: ["x"] }),
      ex("d", { status: "copy_only", copyOnly: 1 }),
    ]);
    expect(rows.map((r) => r.key)).toEqual(["c", "a", "d"]);
  });
});

describe("countWouldPublish", () => {
  it("counts new notes and notes publishing would write, not copy-only or removed", () => {
    const n = countWouldPublish([
      { key: "n", title: "n", kind: "new", summary: null },
      { key: "r", title: "r", kind: "removed", summary: null },
      ex("a", { status: "source_only", fromSource: 1 }),
      ex("b", { status: "copy_only", copyOnly: 1 }),
      ex("c", { status: "details_only" }),
    ]);
    expect(n).toBe(3);
  });
});

describe("changesSummaryLine", () => {
  it("says nothing to publish for an empty list", () => {
    expect(changesSummaryLine([])).toBe("Nothing to publish. The copy matches the source.");
  });
  it("mentions review and overwrite counts", () => {
    const rows = buildChangeRows([
      ex("a", { status: "needs_review", conflicts: 1, reviewBlockIds: ["x"] }),
      ex("b", { status: "copy_only", copyOnly: 1 }),
      ex("c", { status: "source_only", fromSource: 1 }),
    ]);
    const line = changesSummaryLine(rows);
    expect(line).toContain("3 notes differ");
    expect(line).toContain("1 needs review.");
    expect(line).toContain("overwrite edits made in the copy of 2 notes");
  });
  it("uses singular wording", () => {
    const rows = buildChangeRows([ex("a", { status: "source_only", fromSource: 1 })]);
    expect(changesSummaryLine(rows)).toBe("1 note differs between the source and the copy.");
  });
});

describe("blockText and blockLines (M8.2b)", () => {
  const para = (text: string) => JSON.stringify({ type: "paragraph", content: [{ type: "text", text }] });
  const snap = (id: string, content: string) => ({ blockId: id, content, hash: id });

  it("reads the visible text and falls back to the block type", () => {
    expect(blockText(para("Resources"))).toBe("Resources");
    expect(blockText(JSON.stringify({ type: "horizontalRule" }))).toBe("[horizontalRule]");
    expect(blockText("not json")).toBe("(unreadable)");
  });
  it("cuts long text", () => {
    const t = blockText(para("x".repeat(200)));
    expect(t.length).toBe(80);
    expect(t.endsWith("\u2026")).toBe(true);
  });
  it("writes one line per kind of result", () => {
    const lines = blockLines([
      { blockId: "a", classification: "pulled_theirs", base: snap("a", para("old")), theirs: snap("a", para("new")) },
      { blockId: "b", classification: "conflict", theirs: snap("b", para("S")), mine: snap("b", para("C")) },
      { blockId: "c", classification: "added", theirs: snap("c", para("fresh")) },
      { blockId: "d", classification: "kept_mine", mine: snap("d", para("mine")) },
    ]);
    expect(lines[0]).toBe("Source: \u201cnew\u201d (was \u201cold\u201d)");
    expect(lines[1]).toContain("Both changed.");
    expect(lines[2]).toBe("New in source: \u201cfresh\u201d");
    expect(lines[3]).toBe("Edited in copy: \u201cmine\u201d");
  });
  it("caps the list", () => {
    const rs = Array.from({ length: 6 }, (_, i) => ({
      blockId: `b${i}`, classification: "kept_mine" as const, mine: snap(`b${i}`, para(`t${i}`)),
    }));
    const lines = blockLines(rs, 4);
    expect(lines).toHaveLength(5);
    expect(lines[4]).toBe("and 2 more");
  });
  it("carries the lines into the row", () => {
    const r = buildChangeRow({ ...ex("a", { status: "source_only", fromSource: 1 }), blockLines: ["Source: x"] })!;
    expect(r.blockLines).toEqual(["Source: x"]);
  });
});
