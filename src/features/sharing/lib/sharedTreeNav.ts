// src/features/sharing/lib/sharedTreeNav.ts
//
// M6 slice 6.4: PURE helpers on a share's tree.

import type { TreeNode } from "@/features/sharing/lib/sharedRows";

/** Every note id in the tree, root included. */
export function collectTreeIds(tree: TreeNode | null): Set<string> {
  const ids = new Set<string>();
  const walk = (n: TreeNode) => {
    ids.add(n.id);
    for (const c of n.children) walk(c);
  };
  if (tree) walk(tree);
  return ids;
}

/** Rows that start expanded (6.4-E): the root and its direct children. */
export function initialExpanded(tree: TreeNode): Set<string> {
  return new Set<string>([tree.id, ...tree.children.map((c) => c.id)]);
}
