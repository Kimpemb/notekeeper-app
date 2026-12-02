import { describe, expect, it } from "vitest";
import { collectTreeIds, initialExpanded } from "@/features/sharing/lib/sharedTreeNav";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";

const tree: TreeNode = {
  id: "r",
  title: "Root",
  children: [
    { id: "a", title: "A", children: [{ id: "a1", title: "A1", children: [] }] },
    { id: "b", title: "B", children: [] },
  ],
};

describe("tree helpers", () => {
  it("collects every id including the root", () => {
    expect([...collectTreeIds(tree)].sort()).toEqual(["a", "a1", "b", "r"]);
  });
  it("an empty tree has no ids", () => {
    expect(collectTreeIds(null).size).toBe(0);
  });
  it("starts expanded at the root and its direct children only", () => {
    expect([...initialExpanded(tree)].sort()).toEqual(["a", "b", "r"]);
  });
});
