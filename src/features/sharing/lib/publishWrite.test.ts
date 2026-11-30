// src/features/sharing/lib/publishWrite.test.ts
import { describe, expect, it } from "vitest";
import { decideCopyWrite, emptyTally, type ExistingCopy, type WantedCopy } from "@/features/sharing/lib/publishWrite";

const want: WantedCopy = {
  title: "T",
  content: '{"type":"doc","content":[]}',
  parentCopyId: "p",
  sortOrder: 2,
  tags: null,
  frontmatter: null,
};
const same: ExistingCopy = {
  title: "T",
  content: '{"type":"doc","content":[]}',
  parent_id: "p",
  sort_order: 2,
  tags: null,
  frontmatter: null,
  deleted_at: null,
};

describe("decideCopyWrite", () => {
  it("creates a note that does not exist", () => {
    expect(decideCopyWrite(null, want)).toBe("create");
  });
  it("leaves an identical note alone", () => {
    expect(decideCopyWrite(same, want)).toBe("unchanged");
  });
  it.each([
    ["title", { title: "X" }],
    ["content", { content: '{"type":"doc"}' }],
    ["parent", { parent_id: "q" }],
    ["sort order", { sort_order: 3 }],
    ["tags", { tags: "a" }],
    ["frontmatter", { frontmatter: "f" }],
  ])("updates when the %s differs", (_name, patch) => {
    expect(decideCopyWrite({ ...same, ...patch }, want)).toBe("update");
  });
  it("reports a trashed copy instead of writing it", () => {
    expect(decideCopyWrite({ ...same, deleted_at: 5 }, want)).toBe("in_trash");
  });
  it("starts an empty tally", () => {
    expect(emptyTally()).toEqual({ created: 0, updated: 0, unchanged: 0, skippedBusy: [], skippedTrash: [] });
  });
});
