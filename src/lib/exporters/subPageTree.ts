// src/lib/exporters/subPageTree.ts
//
// A note's sub-pages as a tree, and that tree as a nested markdown list.
// Pure functions: no store, no DOM, so they are easy to test.

export interface TreeNote {
  id: string;
  title: string;
  parent_id: string | null;
  deleted_at: number | null;
}

export interface SubPageNode {
  id: string;
  title: string;
  children: SubPageNode[];
}

/** Same title the sidebar shows for an empty one. Newlines and runs of spaces collapse. */
export function displayTitle(title: string | null | undefined): string {
  const t = (title ?? "").replace(/\s+/g, " ").trim();
  return t || "Untitled";
}

/**
 * `rootId` and everything below it. Children keep the order they have in `notes`, which is
 * the order the Sub-pages section under a note shows them in. Trashed notes are skipped and a
 * parent loop (A under B under A) cannot recurse forever. Returns null if `rootId` is unknown.
 */
export function buildSubPageTree(notes: readonly TreeNote[], rootId: string): SubPageNode | null {
  const kids = new Map<string, TreeNote[]>();
  let root: TreeNote | undefined;
  for (const n of notes) {
    if (n.id === rootId) root = n;
    if (n.deleted_at || !n.parent_id) continue;
    const list = kids.get(n.parent_id);
    if (list) list.push(n); else kids.set(n.parent_id, [n]);
  }
  if (!root) return null;

  const seen = new Set<string>([root.id]);
  const walk = (n: TreeNote): SubPageNode => {
    const children: SubPageNode[] = [];
    for (const c of kids.get(n.id) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      children.push(walk(c));
    }
    return { id: n.id, title: n.title, children };
  };
  return walk(root);
}

/** Number of sub-pages below the root, at every depth. */
export function countDescendants(node: SubPageNode): number {
  let total = 0;
  for (const c of node.children) total += 1 + countDescendants(c);
  return total;
}

/**
 * The tree drawn like a file tree, inside a code fence so the alignment survives wherever it
 * is pasted:
 *
 *   Project Atlas
 *   ├── Research
 *   │   ├── Competitors
 *   │   └── Interviews
 *   └── Roadmap
 */
export function subPageTreeToMarkdown(root: SubPageNode): string {
  const lines: string[] = [displayTitle(root.title)];
  const walk = (children: SubPageNode[], prefix: string) => {
    children.forEach((c, i) => {
      const last = i === children.length - 1;
      lines.push(`${prefix}${last ? "└── " : "├── "}${displayTitle(c.title)}`);
      walk(c.children, prefix + (last ? "    " : "│   "));
    });
  };
  walk(root.children, "");
  return "```\n" + lines.join("\n") + "\n```\n";
}
