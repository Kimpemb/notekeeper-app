import { describe, it, expect } from "vitest";
import {
  buildSubPageTree, countDescendants, displayTitle, subPageTreeToMarkdown, type TreeNote,
} from "./subPageTree";

const n = (id: string, title: string, parent_id: string | null, deleted_at: number | null = null): TreeNote =>
  ({ id, title, parent_id, deleted_at });

describe("subPageTree", () => {
  const notes = [
    n("atlas", "Project Atlas", null),
    n("other", "Unrelated", null),
    n("research", "Research", "atlas"),
    n("roadmap", "Roadmap", "atlas"),
    n("comp", "Competitors", "research"),
    n("interviews", "Interviews", "research"),
  ];

  it("builds the tree below a note, in note order", () => {
    const t = buildSubPageTree(notes, "atlas")!;
    expect(t.children.map((c) => c.title)).toEqual(["Research", "Roadmap"]);
    expect(t.children[0].children.map((c) => c.title)).toEqual(["Competitors", "Interviews"]);
    expect(countDescendants(t)).toBe(4);
  });

  it("draws a file-style tree inside a code fence", () => {
    const md = subPageTreeToMarkdown(buildSubPageTree(notes, "atlas")!);
    expect(md).toBe(
      "```\n" +
      "Project Atlas\n" +
      "├── Research\n" +
      "│   ├── Competitors\n" +
      "│   └── Interviews\n" +
      "└── Roadmap\n" +
      "```\n"
    );
  });

  it("indents under the last branch with spaces, not a bar", () => {
    const deep = [n("r", "Root", null), n("a", "A", "r"), n("b", "B", "a")];
    expect(subPageTreeToMarkdown(buildSubPageTree(deep, "r")!)).toBe(
      "```\nRoot\n└── A\n    └── B\n```\n"
    );
  });

  it("a note with no sub-pages is just itself", () => {
    const t = buildSubPageTree(notes, "other")!;
    expect(t.children).toEqual([]);
    expect(countDescendants(t)).toBe(0);
    expect(subPageTreeToMarkdown(t)).toBe("```\nUnrelated\n```\n");
  });

  it("skips trashed sub-pages and everything below them", () => {
    const withTrash = [...notes, n("old", "Old", "atlas", 123), n("oldkid", "Old kid", "old")];
    const t = buildSubPageTree(withTrash, "atlas")!;
    expect(t.children.map((c) => c.title)).toEqual(["Research", "Roadmap"]);
  });

  it("does not loop forever on a parent cycle", () => {
    const cyc = [n("a", "A", "b"), n("b", "B", "a")];
    const t = buildSubPageTree(cyc, "a")!;
    expect(t.children.map((c) => c.id)).toEqual(["b"]);
    expect(t.children[0].children).toEqual([]);
  });

  it("returns null for an unknown note", () => {
    expect(buildSubPageTree(notes, "nope")).toBeNull();
  });

  it("cleans titles", () => {
    expect(displayTitle("")).toBe("Untitled");
    expect(displayTitle("   ")).toBe("Untitled");
    expect(displayTitle("a\n  b")).toBe("a b");
  });
});
