// src/features/sharing/components/SharedTree.tsx
//
// M6 slice 6.4: the tree of the open share (titles only, expandable, sidebar-style indentation).
// Pure display: clicking a row asks the parent to open that note.
// UI-B: with hideRoot the root row is not drawn (the share's card above it is the root) and its
// children start at the top level. Hover follows the app pattern (see the handoff, section 1).

import { useState } from "react";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";
import { initialExpanded } from "@/features/sharing/lib/sharedTreeNav";
import { SHARED_UNTITLED } from "@/features/sharing/lib/sharedWithMeText";

interface Props {
  tree: TreeNode;
  selectedId: string | null;
  onSelect: (noteId: string) => void;
  /** Draw the root's children at the top level instead of the root row itself. */
  hideRoot?: boolean;
}

export function SharedTree({ tree, selectedId, onSelect, hideRoot = false }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => initialExpanded(tree));

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function row(node: TreeNode, depth: number): React.ReactNode {
    const hasKids = node.children.length > 0;
    const open = expanded.has(node.id);
    const active = node.id === selectedId;
    return (
      <li key={node.id}>
        <div
          className={[
            "flex items-center gap-1 pr-2 py-1 cursor-pointer transition-colors",
            active ? "bg-blue-500/10" : "hover:bg-black/[0.06] dark:hover:bg-white/[0.07]",
          ].join(" ")}
          style={{ paddingLeft: (hideRoot ? 22 : 8) + depth * 14 }}
          onClick={() => onSelect(node.id)}
        >
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              if (hasKids) toggle(node.id);
            }}
            className="w-4 h-4 flex items-center justify-center shrink-0 text-idemora-text-muted"
            aria-label={open ? "Collapse" : "Expand"}
            style={{ visibility: hasKids ? "visible" : "hidden" }}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 12 12"
              fill="none"
              style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform 120ms" }}
            >
              <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <span className="text-sm text-idemora-text-normal truncate">{node.title || SHARED_UNTITLED}</span>
        </div>
        {hasKids && open && <ul>{node.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  }

  if (hideRoot) {
    if (tree.children.length === 0) return null;
    return <ul className="pb-1">{tree.children.map((c) => row(c, 0))}</ul>;
  }
  return <ul className="py-1">{row(tree, 0)}</ul>;
}
