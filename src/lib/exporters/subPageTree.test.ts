import { describe, it, expect } from "vitest";
import { compareBySortOrder } from "../noteSort";
import {
  buildSubPageTree, buildVaultTree, countDescendants, displayTitle, subPageTreeToMarkdown, type TreeNote,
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

describe("buildVaultTree", () => {
  interface V extends TreeNote { updated_at: number; created_at: number; source_type?: string }
  const v = (id: string, title: string, parent_id: string | null, updated_at: number, extra: Partial<V> = {}): V =>
    ({ id, title, parent_id, deleted_at: null, updated_at, created_at: updated_at, ...extra });
  const titles = (nodes: { title: string }[]) => nodes.map((c) => c.title);

  const notes: V[] = [
    v("a", "Alpha", null, 10),
    v("b", "Beta", null, 30),
    v("c", "Gamma", null, 20),
    v("a1", "Alpha child old", "a", 1),
    v("a2", "Alpha child new", "a", 5),
  ];

  it("keeps store order without a comparator and counts only real notes", () => {
    const { root, count } = buildVaultTree(notes);
    expect(root.title).toBe("Vault");
    expect(titles(root.children)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(count).toBe(5);
  });

  it("sorts every level with the comparator", () => {
    const { root } = buildVaultTree(notes, { compare: compareBySortOrder("modified-desc") });
    expect(titles(root.children)).toEqual(["Beta", "Gamma", "Alpha"]);
    expect(titles(root.children[2].children)).toEqual(["Alpha child new", "Alpha child old"]);
  });

  it("lists pinned top-level notes first, in sort order", () => {
    const { root } = buildVaultTree(notes, {
      compare: compareBySortOrder("alpha-asc"),
      pinnedIds: new Set(["c", "b"]),
    });
    expect(titles(root.children)).toEqual(["Beta", "Gamma", "Alpha"]);
  });

  it("leaves out trashed notes and excluded ones with their sub-pages", () => {
    const all = [
      ...notes,
      v("t", "Trashed", null, 99, { deleted_at: 5 }),
      v("np", "Scratch", null, 98, { source_type: "notepad" }),
      v("np1", "Under scratch", "np", 97),
    ];
    const { root, count } = buildVaultTree(all, { exclude: (n) => n.source_type === "notepad" });
    expect(titles(root.children)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(count).toBe(5);
  });

  it("skips orphans and parent loops like the sidebar does", () => {
    const odd = [
      ...notes,
      v("o", "Orphan", "missing", 1),
      v("x", "Loop X", "y", 1),
      v("y", "Loop Y", "x", 1),
      v("kid", "Under trashed", "gone", 1),
      v("gone", "Gone", null, 1, { deleted_at: 3 }),
    ];
    const { root, count } = buildVaultTree(odd);
    expect(titles(root.children)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(count).toBe(5);
  });

  it("draws the vault as a file tree", () => {
    const md = subPageTreeToMarkdown(buildVaultTree(notes.slice(0, 2).concat(notes.slice(3, 4))).root);
    expect(md).toBe("```\nVault\n├── Alpha\n│   └── Alpha child old\n└── Beta\n```\n");
  });

  it("returns an empty tree for an empty vault", () => {
    expect(buildVaultTree([]).count).toBe(0);
  });
});
