// src/features/editor/components/Editor/SubPageTreePanel.tsx
//
// The "Sub-pages" view of the Outline panel: this note and everything below it as a tree,
// click to open, one button to copy it as a markdown list. Shown instead of the headings
// when the switch at the top of the panel is on "Sub-pages" (see outlineMode.ts).
import { useEffect, useMemo, useState } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import {
  buildSubPageTree, countDescendants, displayTitle, type SubPageNode,
} from "@/lib/exporters/subPageTree";
import { copySubPageTree } from "@/lib/exporters/copyMarkdown";
import { useOutlineModeStore } from "./outlineMode";

const iconBtn =
  "w-6 h-6 flex items-center justify-center rounded-md text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors duration-100";

// ── Headings | Sub-pages switch, shown in both views ─────────────────────────

export function OutlineModeSwitch({ paneId }: { paneId: 1 | 2 }) {
  const mode = useOutlineModeStore((s) => s.modes[paneId]);
  const setMode = useOutlineModeStore((s) => s.setMode);
  const base = "flex-1 py-1 text-[11px] font-medium rounded-md transition-colors duration-100";
  const on = "bg-black/[0.08] dark:bg-white/[0.10] text-idemora-text-normal";
  const off = "text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";
  return (
    <div className="flex gap-1 px-3 py-2 border-b border-idemora-border shrink-0" role="tablist" aria-label="Outline view">
      <button
        role="tab"
        aria-selected={mode === "headings"}
        onClick={() => setMode(paneId, "headings")}
        className={`${base} ${mode === "headings" ? on : off}`}
      >
        Headings
      </button>
      <button
        role="tab"
        aria-selected={mode === "subpages"}
        onClick={() => setMode(paneId, "subpages")}
        className={`${base} ${mode === "subpages" ? on : off}`}
      >
        Sub-pages
      </button>
    </div>
  );
}

// ── Tree ─────────────────────────────────────────────────────────────────────

interface RowProps {
  node: SubPageNode;
  isRoot: boolean;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onOpen: (id: string, e: React.MouseEvent) => void;
}

function TreeRow({ node, isRoot, collapsed, onToggle, onOpen }: RowProps) {
  const hasKids = node.children.length > 0;
  // The root (the open note) is always expanded.
  const isCollapsed = hasKids && !isRoot && collapsed.has(node.id);
  const title = displayTitle(node.title);
  return (
    <li>
      <div
        className={[
          "flex items-center gap-1.5 pr-2 pl-2.5 rounded-r-lg transition-colors duration-150",
          isRoot
            ? "bg-blue-500/10 text-blue-400"
            : "text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07]",
        ].join(" ")}
      >
        {hasKids && !isRoot ? (
          <button
            onClick={() => onToggle(node.id)}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? "Expand" : "Collapse"}
            className="w-[18px] h-[18px] shrink-0 flex items-center justify-center rounded text-idemora-text-faint hover:text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors duration-100"
          >
            <svg
              width="10" height="10" viewBox="0 0 10 10" fill="none"
              className={`transition-transform duration-150 motion-reduce:transition-none ${isCollapsed ? "" : "rotate-90"}`}
            >
              <path d="M3.5 2l3 3-3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : (
          <span className="w-[18px] h-[18px] shrink-0 flex items-center justify-center">
            <span className={`w-1.5 h-1.5 rounded-full ${isRoot ? "bg-blue-400" : "bg-idemora-text-faint"}`} />
          </span>
        )}
        {isRoot ? (
          <span className="flex-1 min-w-0 py-1.5 text-sm font-semibold leading-snug truncate" title={title}>{title}</span>
        ) : (
          <button
            onClick={(e) => onOpen(node.id, e)}
            title={title}
            className="flex-1 min-w-0 py-1.5 text-left text-xs font-medium leading-snug truncate text-idemora-text-muted"
          >
            {title}
          </button>
        )}
        {isCollapsed && (
          <span className="shrink-0 text-[11px] leading-[18px] px-1.5 rounded-full tabular-nums text-idemora-text-muted bg-black/[0.06] dark:bg-white/[0.07]">
            {countDescendants(node)}
          </span>
        )}
      </div>
      {hasKids && !isCollapsed && (
        <ul className="ml-[19px] border-l border-idemora-border">
          {node.children.map((c) => (
            <TreeRow key={c.id} node={c} isRoot={false} collapsed={collapsed} onToggle={onToggle} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  );
}

function idsWithKids(node: SubPageNode, out: string[] = []): string[] {
  for (const c of node.children) {
    if (c.children.length > 0) out.push(c.id);
    idsWithKids(c, out);
  }
  return out;
}

interface Props {
  paneId: 1 | 2;
  noteId: string;
}

export function SubPageTreePanel({ paneId, noteId }: Props) {
  const notes = useNoteStore((s) => s.notes);
  const setActive = useNoteStore((s) => s.setActiveNote);
  const closeOutline = useUIStore((s) => s.closeOutline);
  const replaceTab = useUIStore((s) => s.replaceTab);
  const openTabNextTo = useUIStore((s) => s.openTabNextTo);

  const tree = useMemo(() => buildSubPageTree(notes, noteId), [notes, noteId]);
  const total = tree ? countDescendants(tree) : 0;
  // The page above this one, so you can walk back up after opening a sub-page.
  const parent = useMemo(() => {
    const me = notes.find((n) => n.id === noteId);
    if (!me?.parent_id) return null;
    return notes.find((n) => n.id === me.parent_id && !n.deleted_at) ?? null;
  }, [notes, noteId]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => { setCollapsed(new Set()); }, [noteId]);

  const collapsibleIds = useMemo(() => (tree ? idsWithKids(tree) : []), [tree]);
  const anyOpen = collapsibleIds.some((id) => !collapsed.has(id));

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Same behaviour as clicking a page in the Sub-pages section under a note.
  function openPage(id: string, e: React.MouseEvent) {
    const isMac = navigator.platform.toUpperCase().includes("MAC");
    const isCtrl = isMac ? e.metaKey : e.ctrlKey;
    if (isCtrl) {
      openTabNextTo(id, { pane: paneId, sourceNoteId: noteId });
      return;
    }
    if (paneId === 2) {
      useUIStore.setState((s) => ({
        pane2Tabs: s.pane2Tabs.map((t) =>
          t.id === s.pane2ActiveTabId ? { ...t, noteId: id } : t
        ),
      }));
    } else {
      setActive(id);
      replaceTab(id);
    }
  }

  return (
    <div className="flex flex-col h-full w-56 shrink-0 border-l border-idemora-border bg-idemora-bg-secondary">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-idemora-border shrink-0">
        <div className="flex items-center gap-2">
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="text-idemora-text-muted shrink-0">
            <path d="M2 3h9M2 6h6M2 9h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          <span className="text-xs font-semibold text-idemora-text-muted uppercase tracking-wider">Outline</span>
          {total > 0 && (
            <span className="text-xs text-idemora-text-faint tabular-nums ml-1">({total})</span>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {total > 0 && (
            <button
              onClick={() => { void copySubPageTree(noteId); }}
              title="Copy tree as Markdown"
              aria-label="Copy sub-page tree as Markdown"
              className={iconBtn}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
                <path d="M8 4V2.7A1.2 1.2 0 006.8 1.5H2.7A1.2 1.2 0 001.5 2.7v4.1A1.2 1.2 0 002.7 8H4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
            </button>
          )}
          {collapsibleIds.length > 0 && (
            <button
              onClick={() => setCollapsed(anyOpen ? new Set(collapsibleIds) : new Set())}
              title={anyOpen ? "Collapse all" : "Expand all"}
              aria-label={anyOpen ? "Collapse all sub-pages" : "Expand all sub-pages"}
              className={iconBtn}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                {anyOpen ? (
                  <path d="M2.5 6.5L6 3l3.5 3.5M2.5 10.5L6 7l3.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                ) : (
                  <path d="M2.5 3.5L6 7l3.5-3.5M2.5 7.5L6 11l3.5-3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                )}
              </svg>
            </button>
          )}
          <button onClick={() => closeOutline(paneId)} aria-label="Close outline" className={iconBtn}>
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
              <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <OutlineModeSwitch paneId={paneId} />

      {/* Body */}
      <div className="flex-1 overflow-y-auto py-2">
        {parent && (
          <button
            onClick={(e) => openPage(parent.id, e)}
            title={`Up to ${displayTitle(parent.title)}`}
            className="flex items-center gap-1.5 w-full px-2.5 py-1.5 mb-1 text-left text-[11px] text-idemora-text-faint hover:text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors duration-100"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" className="shrink-0">
              <path d="M5 8.5V2M2.5 4.5L5 2l2.5 2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="truncate">{displayTitle(parent.title)}</span>
          </button>
        )}
        {!tree || total === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="text-idemora-text-faint">
              <path d="M5 5h6M8 5v8h8M8 13v6h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <p className="text-xs text-idemora-text-muted">No sub-pages yet.</p>
          </div>
        ) : (
          <ul>
            <TreeRow node={tree} isRoot collapsed={collapsed} onToggle={toggle} onOpen={openPage} />
          </ul>
        )}
      </div>
    </div>
  );
}
