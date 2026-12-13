// src/features/notes/components/Sidebar/NoteTreeItem.tsx
import { useState, useRef, useEffect, useMemo } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { ConfirmModal } from "@/features/ui/components/ConfirmModal";
import { MoveNoteModal } from "@/features/ui/components/MoveNoteModal";
import { ShareDialog } from "@/features/sharing/components/ShareDialog";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";
import { useShareMarkerStore } from "@/features/sharing/store/useShareMarkerStore";
import { markerTooltip } from "@/features/sharing/lib/shareMarker";
import { useFollowStore } from "@/features/sharing/store/useFollowStore";
import { DOT_TOOLTIP } from "@/features/sharing/lib/followText";
import { canOfferShare } from "@/features/sharing/lib/shareEligibility";
import type { Note, BookmarkGroup } from "@/types";

type SortOrder = 
  | "alpha-asc" 
  | "alpha-desc" 
  | "modified-desc" 
  | "modified-asc" 
  | "created-desc" 
  | "created-asc";

type ContextItemId =
  | "new-sub-note"
  | "open-in-new-tab"
  | "open-in-split"
  | "open-in-local-graph"
  | "rename"
  | "pin"
  | "bookmark"
  | "share"
  | "move"
  | "rag-exclude"
  | "trash";

interface Props {
  noteId: string;
  depth: number;
  flatOrderedIds: string[];
  lastSelectedIdRef: React.MutableRefObject<string | null>;
  focusedNoteId: string | null;
  setFocusedNoteId: (id: string | null) => void;
  sortOrder: SortOrder;
}

interface ContextMenuPos { x: number; y: number; flip: boolean; }

// ── Group picker modal for bookmarks ─────────────────────────────────────────
interface GroupPickerProps {
  open: boolean;
  noteTitle: string;
  onClose: () => void;
  onSelect: (groupId: string | null) => void;
}

function GroupPickerModal({ open, noteTitle, onClose, onSelect }: GroupPickerProps) {
  const bookmarks = useNoteStore((s) => s.bookmarks);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  
  if (!open) return null;
  
  const groups = bookmarks.filter((b): b is BookmarkGroup => b.kind === "group");
  
  return (
    <div
      data-overlay-sentinel className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        className="w-[480px] rounded-lg bg-idemora-bg-primary border border-idemora-border shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-7 pt-7 pb-6">
          <span className="text-lg font-medium text-idemora-text-normal">Add bookmark</span>
          <button
            onClick={onClose}
            className="p-1 text-idemora-text-faint hover:text-idemora-text-muted transition-colors duration-100"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        {/* Form fields */}
        <div className="px-7">
          {/* Title field (read-only, shows note title) */}
          <div className="flex items-center gap-4 py-3 border-b border-idemora-border/10">
            <span className="text-sm text-idemora-text-muted w-[110px] shrink-0">Title</span>
            <input
              type="text"
              value={noteTitle}
              readOnly
              className="flex-1 bg-idemora-bg-secondary border border-idemora-border rounded-md px-3 py-2 text-sm text-idemora-text-normal outline-none focus:border-blue-500/50 transition-colors duration-100"
            />
          </div>

          {/* Bookmark group dropdown */}
          <div className="flex items-center gap-4 py-3">
            <span className="text-sm text-idemora-text-muted w-[110px] shrink-0">Bookmark group</span>
            <select
              value={selectedGroupId ?? ""}
              onChange={(e) => setSelectedGroupId(e.target.value || null)}
              className="flex-1 bg-idemora-bg-secondary border border-idemora-border rounded-md px-3 py-2 text-sm text-idemora-text-normal outline-none focus:border-blue-500/50 transition-colors duration-100 cursor-pointer"
            >
              <option value="">No group (top level)</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>

          {groups.length === 0 && (
            <div className="mt-1 mb-2 text-xs text-idemora-text-faint">
              No groups yet. Create one in Bookmarks panel.
            </div>
          )}
        </div>

        {/* Footer buttons */}
        <div className="flex justify-end gap-2.5 mt-5 pt-4 pb-6 px-7 border-t border-idemora-border/10">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-md text-sm text-idemora-text-muted bg-idemora-bg-secondary border border-idemora-border hover:bg-idemora-bg-primary transition-colors duration-100"
          >
            Cancel
          </button>
          <button
            onClick={() => { onSelect(selectedGroupId); onClose(); }}
            className="px-4 py-2 rounded-md text-sm font-medium bg-blue-500/10 text-blue-400 hover:bg-blue-500/20 transition-colors duration-100"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

export function NoteTreeItem({
  noteId, depth, flatOrderedIds, lastSelectedIdRef, focusedNoteId, setFocusedNoteId, sortOrder,
}: Props) {
  const notes        = useNoteStore((s) => s.notes);
  const activeNoteId   = useNoteStore((s) => s.activeNoteId);
  const activePaneId   = useUIStore((s) => s.activePaneId);
  const setActive    = useNoteStore((s) => s.setActiveNote);
  const createChild  = useNoteStore((s) => s.createChildNote);
  const deleteNote   = useNoteStore((s) => s.deleteNote);
  const deleteNotes  = useNoteStore((s) => s.deleteNotes);
  const updateNote   = useNoteStore((s) => s.updateNote);
  const pinNote      = useNoteStore((s) => s.pinNote);
  const unpinNote    = useNoteStore((s) => s.unpinNote);
  const isPinned     = useNoteStore((s) => s.isPinned(noteId));
  const setRagExcluded = useNoteStore((s) => s.setRagExcluded);
  
  // ─── Bookmark actions ──────────────────────────────────────────────────────
  const isBookmarked     = useNoteStore((s) => s.isBookmarked(noteId));
  const getBookmarkForNote = useNoteStore((s) => s.getBookmarkForNote);
  const addBookmark      = useNoteStore((s) => s.addBookmark);
  const removeBookmark   = useNoteStore((s) => s.removeBookmark);

  const expandedNodes        = useUIStore((s) => s.expandedNodes);
  const toggleNode           = useUIStore((s) => s.toggleNode);
  const replaceTab           = useUIStore((s) => s.replaceTab);
  const replacePane2Tab = useUIStore((s) => s.replacePane2Tab);
  const openTab              = useUIStore((s) => s.openTab);
  const openInSplit          = useUIStore((s) => s.openInSplit);
  const openGraphForNote     = useUIStore((s) => s.openGraphForNote);
  const isSelected           = useUIStore((s) => s.isNoteSelected(noteId));
  const toggleNoteSelection  = useUIStore((s) => s.toggleNoteSelection);
  const selectNoteRange      = useUIStore((s) => s.selectNoteRange);
  const clearSelection       = useUIStore((s) => s.clearSelection);
 

  const [contextMenu, setContextMenu] = useState<ContextMenuPos | null>(null);
  const [renaming, setRenaming]       = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmOpen, setConfirmOpen]         = useState(false);
  // Ids to trash when the right-clicked note is part of a multi-selection; null = just this note.
  const [trashIds, setTrashIds] = useState<string[] | null>(null);
  // How many notes are selected, but only for rows that are themselves selected (cheap primitive selector).
  const multiCount = useUIStore((s) => (s.selectedNoteIds.has(noteId) ? s.selectedNoteIds.size : 0));
  const [moveOpen, setMoveOpen]               = useState(false);
  // Ids to move when the right-clicked note is part of a multi-selection; null = just this note.
  const [moveIds, setMoveIds]                 = useState<string[] | null>(null);
  const [ragExcludeOpen, setRagExcludeOpen]   = useState(false);
  const [shareOpen, setShareOpen]             = useState(false);
  const copyIds = useCopyIdStore((s) => s.ids);
  // How many people this note is shared with, or undefined when it is not shared (5.6).
  const sharedPeople = useShareMarkerStore((s) => s.marks.get(noteId));
  // Tier 2: the clone root this note follows, when the source has updates for it (the blue dot).
  const followRoot = useFollowStore((s) => s.dots.get(noteId));
  // A collapsed note shows the dot too when a note inside it has an update, so it is not hidden.
  const followRootInside = useFollowStore((s) => s.ancestorDots.get(noteId));
  const [focusedItem, setFocusedItem] = useState<ContextItemId>("new-sub-note");
  
  // ─── Group picker state ───────────────────────────────────────────────────
  const [showGroupPicker, setShowGroupPicker] = useState(false);
  const [pendingBookmarkNoteId, setPendingBookmarkNoteId] = useState<string | null>(null);
  const [pendingBookmarkTitle, setPendingBookmarkTitle] = useState<string>("");

  const renameRef      = useRef<HTMLInputElement>(null);
  const menuRef        = useRef<HTMLDivElement>(null);
  const focusedItemRef = useRef<ContextItemId>("new-sub-note");

  useEffect(() => { focusedItemRef.current = focusedItem; }, [focusedItem]);

  // ── Sort notes function ─────────────────────────────────────────────────────
  const sortNotes = (notesArray: Note[]): Note[] => {
    return [...notesArray].sort((a, b) => {
      switch (sortOrder) {
        case "alpha-asc":
          return a.title.localeCompare(b.title);
        case "alpha-desc":
          return b.title.localeCompare(a.title);
        case "modified-desc":
          return b.updated_at - a.updated_at;
        case "modified-asc":
          return a.updated_at - b.updated_at;
        case "created-desc":
          return b.created_at - a.created_at;
        case "created-asc":
          return a.created_at - b.created_at;
        default:
          return b.updated_at - a.updated_at;
      }
    });
  };

  const note        = useMemo(() => notes.find((n) => n.id === noteId), [notes, noteId]);
  const isRagExcluded  = note?.rag_excluded === 1;
  // Memoized: a selection toggle doesn't change `notes`, so rows skip the O(N) filter and sort.
  const children    = useMemo(
    () => sortNotes(notes.filter((n) => n.parent_id === noteId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sortNotes only depends on sortOrder
    [notes, noteId, sortOrder],
  );
  const isActive    = activeNoteId === noteId;
  const isExpanded  = expandedNodes.has(noteId);
  const hasChildren = children.length > 0;
  const isRoot      = note?.parent_id === null;
  const canShare    = canOfferShare({
    sourceType: note?.source_type,
    isCanvas: note?.is_canvas,
    isCopy: copyIds.has(noteId),
    deleted: note?.deleted_at != null,
  });
  const isFocused   = focusedNoteId === noteId;

  const navItems: ContextItemId[] = [
    "new-sub-note", "open-in-new-tab", "open-in-split", "open-in-local-graph", "rename",
    ...(isRoot ? (["pin"] as ContextItemId[]) : []),
    "bookmark",
    ...(canShare ? (["share"] as ContextItemId[]) : []),
    "rag-exclude", "move", "trash",
  ];

  // The copy ids (published copies and the Published container) are read from the local mirror
  // once; every row asks, the store ignores repeats.
  useEffect(() => {
    if (!useCopyIdStore.getState().loaded) void useCopyIdStore.getState().load();
    if (!useShareMarkerStore.getState().loaded) void useShareMarkerStore.getState().load();
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    setFocusedItem("new-sub-note");

    function handleMouse(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setContextMenu(null);
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setContextMenu(null); return; }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusedItem((cur) => { const idx = navItems.indexOf(cur); return navItems[Math.min(idx + 1, navItems.length - 1)]; });
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusedItem((cur) => { const idx = navItems.indexOf(cur); return navItems[Math.max(idx - 1, 0)]; });
      }
      if (e.key === "Enter") { e.preventDefault(); triggerItem(focusedItemRef.current); }
    }

    document.addEventListener("mousedown", handleMouse);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleMouse);
      document.removeEventListener("keydown", handleKey);
    };
  }, [contextMenu]);

  const handleGroupSelect = (groupId: string | null) => {
    if (pendingBookmarkNoteId) {
      addBookmark(pendingBookmarkNoteId, groupId);
      setPendingBookmarkNoteId(null);
      setPendingBookmarkTitle("");
    }
    setShowGroupPicker(false);
  };

  function triggerItem(item: ContextItemId) {
    switch (item) {
      case "new-sub-note":
        setContextMenu(null);
        if (note?.source_type === "notepad") break;
        createChild(noteId).then(() => { if (!isExpanded) toggleNode(noteId); }).catch(console.error);
        break;
      case "open-in-new-tab":
        setContextMenu(null);
        openTab(noteId);
        setActive(noteId, true);
        break;
      case "open-in-split":
        setContextMenu(null);
        openInSplit(noteId);
        break;
      case "open-in-local-graph":
        setContextMenu(null);
        openGraphForNote(noteId);
        break;
      case "rename":
        setContextMenu(null);
        setRenameValue(note!.title);
        setRenaming(true);
        break;
      case "pin":
        setContextMenu(null);
        isPinned ? unpinNote(noteId).catch(console.error) : pinNote(noteId).catch(console.error);
        break;
      case "bookmark":
        setContextMenu(null);
        if (isBookmarked) {
          const b = getBookmarkForNote(noteId);
          if (b) removeBookmark(b.id);
        } else {
          setPendingBookmarkNoteId(noteId);
          setPendingBookmarkTitle(note?.title ?? "Untitled");
          setShowGroupPicker(true);
        }
        break;
      case "share":
        setContextMenu(null);
        setShareOpen(true);
        break;
      case "move": {
        const sel = useUIStore.getState().selectedNoteIds;
        setMoveIds(sel.has(noteId) && sel.size > 1 ? [...sel] : null);
        setContextMenu(null);
        setMoveOpen(true);
        break;
      }
      case "trash": {
        const sel = useUIStore.getState().selectedNoteIds;
        setTrashIds(sel.has(noteId) && sel.size > 1 ? [...sel] : null);
        setContextMenu(null);
        setConfirmOpen(true);
        break;
      }
      case "rag-exclude":
        setContextMenu(null);
        if (isRagExcluded) {
          const hasExcludedChildren = children.some((c) => c.rag_excluded === 1);
          if (hasExcludedChildren) {
            setRagExcludeOpen(true);
          } else {
            setRagExcluded(noteId, false).catch(console.error);
          }
        } else if (hasChildren) {
          // Excluding a note with children: ask about cascade
          setRagExcludeOpen(true);
        } else {
          // Excluding a leaf note: no dialog needed
          setRagExcluded(noteId, true).catch(console.error);
        }
        break;
    }
  }

  useEffect(() => { if (renaming) renameRef.current?.select(); }, [renaming]);

  useEffect(() => {
    if (!isActive) return;
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      if (useUIStore.getState().selectedNoteIds.size > 0) return;
      if (e.key === "Delete") { e.preventDefault(); setConfirmOpen(true); }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isActive]);

  if (!note) return null;
  const indentPx = depth * 16;

  function handleClick(e: React.MouseEvent) {
    const isMac  = navigator.platform.toUpperCase().includes("MAC");
    const isCtrl = isMac ? e.metaKey : e.ctrlKey;

    if (isCtrl) {
      e.preventDefault();
      toggleNoteSelection(noteId);
      lastSelectedIdRef.current = noteId;
      setFocusedNoteId(noteId);
      return;
    }

    if (e.shiftKey && lastSelectedIdRef.current && flatOrderedIds.length > 0) {
      e.preventDefault();
      selectNoteRange(lastSelectedIdRef.current, noteId, flatOrderedIds);
      setFocusedNoteId(noteId);
      return;
    }

    if (useUIStore.getState().selectedNoteIds.size > 0) clearSelection();
    setFocusedNoteId(noteId);

    if (isActive) {
      if (hasChildren) toggleNode(noteId);
    } else {
      if (activePaneId === 2) {
        replacePane2Tab(noteId);
      } else {
        setActive(noteId);
        replaceTab(noteId);
      }
      lastSelectedIdRef.current = noteId;
    }
  }

  function handleChevronClick(e: React.MouseEvent) {
    e.stopPropagation();
    toggleNode(noteId);
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, flip: window.innerHeight - e.clientY < 220 });
  }

  async function commitRename() {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== note!.title) await updateNote(noteId, { title: trimmed });
    setRenaming(false);
  }

  const rowClass = isSelected
    ? "bg-black/[0.09] dark:bg-white/[0.12] text-idemora-text-normal"
    : isActive
      ? "bg-black/[0.09] dark:bg-white/[0.12] text-idemora-text-normal font-medium"
      : isFocused
        ? "bg-black/[0.06] dark:bg-white/[0.07] text-idemora-text-normal ring-1 ring-inset ring-idemora-border"
        : "text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";

  return (
    <div className="select-none">
      <div
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        style={{ paddingLeft: `${indentPx + 6}px` }}
        className={`group flex items-center gap-1 h-7 pr-1.5 rounded-md cursor-pointer transition-all duration-150 ${rowClass}`}
      >
        <span
          onClick={handleChevronClick}
          className={`shrink-0 w-4 h-4 flex items-center justify-center transition-transform duration-150 ${
            hasChildren ? "opacity-40" : "opacity-0 pointer-events-none"
          } ${isExpanded ? "rotate-90" : ""}`}
        >
          <svg width="9" height="9" viewBox="0 0 8 8" fill="none">
            <path d="M2 1.5l3 2.5-3 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </span>
        <span className={`shrink-0 w-4 h-4 mr-1 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4 ${
          note.source_type === "pdf"  ? "opacity-80 text-red-400"  :
          note.source_type === "docx" ? "opacity-80 text-blue-400" :
          note.source_type === "pptx" ? "opacity-80 text-orange-400" :
          note.source_type === "notepad" ? "opacity-80 text-amber-400" :
          "opacity-40"
        }`}>
          {note.is_canvas ? (
            <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
              <rect x="1" y="1" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
              <circle cx="4" cy="4" r="1" fill="currentColor"/>
              <circle cx="8" cy="4" r="1" fill="currentColor"/>
              <path d="M3 8l2-2 2 1.5 2-2.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            ) : note.source_type === "notepad" ? (
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
                <rect x="2" y="2" width="8" height="9" rx="1" stroke="currentColor" strokeWidth="1.1"/>
                <path d="M4 1v2M6 1v2M8 1v2" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
                <path d="M4 5.5h4M4 7.3h4M4 9h2.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
              </svg>
            ) : note.source_type === "pdf" ? (
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
                <path d="M2 1.5h5.5L10 4v6.5a.5.5 0 01-.5.5h-7a.5.5 0 01-.5-.5v-9a.5.5 0 01.5-.5z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
                <path d="M7.5 1.5V4H10" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
              </svg>
            ) : note.source_type === "docx" ? (
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
                <path d="M2 1.5h5.5L10 4v6.5a.5.5 0 01-.5.5h-7a.5.5 0 01-.5-.5v-9a.5.5 0 01.5-.5z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
                <path d="M7.5 1.5V4H10" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
                <path d="M4 6.5h4M4 8.5h2.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
              </svg>
            ) : note.source_type === "pptx" ? (
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
                <path d="M2 1.5h5.5L10 4v6.5a.5.5 0 01-.5.5h-7a.5.5 0 01-.5-.5v-9a.5.5 0 01.5-.5z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
                <path d="M7.5 1.5V4H10" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
                <circle cx="5" cy="7" r="1.5" stroke="currentColor" strokeWidth="1"/>
                <path d="M5 5.5V4M6.5 7H8" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
              </svg>
            ) : hasChildren ? (
            <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
              <path d="M1 3a1 1 0 011-1h2.5l1 1.5H10a1 1 0 011 1V9a1 1 0 01-1 1H2a1 1 0 01-1-1V3z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
              <rect x="1.5" y="1" width="9" height="10" rx="1" stroke="currentColor" strokeWidth="1.2"/>
              <path d="M3.5 4h5M3.5 6.5h5M3.5 9h3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
            </svg>
          )}
        </span>
        {renaming ? (
          <input
            ref={renameRef}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setRenaming(false); }}
            onClick={(e) => e.stopPropagation()}
            className="flex-1 bg-idemora-bg-primary text-idemora-text-normal text-sm px-1 rounded outline-none border border-idemora-border focus:border-blue-500/50 min-w-0"
          />
        ) : (
          <>
            <span
              className={`flex-1 text-sm leading-5 overflow-hidden whitespace-nowrap transition-colors duration-150 min-w-0 text-idemora-text-normal`}
              style={{ maskImage: "linear-gradient(to right, black calc(100% - 16px), transparent 100%)", WebkitMaskImage: "linear-gradient(to right, black calc(100% - 16px), transparent 100%)" }}
            >
              {note.title}
            </span>
            {note.source_type !== "notepad" && (
              <button
                onClick={(e) => { e.stopPropagation(); triggerItem("new-sub-note"); }}
                title="New sub-note"
                className="shrink-0 w-4 h-4 flex items-center justify-center rounded cursor-pointer opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all duration-100 text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
              >
                <svg width="11" height="11" viewBox="0 0 10 10" fill="none">
                  <path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                </svg>
              </button>
            )}
            {isPinned && (
              <span className="shrink-0 opacity-40">
                <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor">
                  <path d="M5 0L6.2 3.8H10L7 6.2L8.1 10L5 7.8L1.9 10L3 6.2L0 3.8H3.8L5 0Z"/>
                </svg>
              </span>
            )}
            {isBookmarked && (
              <span className="shrink-0 opacity-40">
                <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor">
                  <path d="M2 1h6v8l-3-2-3 2V1z" stroke="currentColor" strokeWidth="1" fill="none"/>
                </svg>
              </span>
            )}
            {sharedPeople !== undefined && (canShare ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setShareOpen(true); }}
                title={`${markerTooltip(sharedPeople)}. Click to manage.`}
                aria-label="Manage sharing"
                className="shrink-0 w-4 h-4 flex items-center justify-center rounded cursor-pointer text-blue-600 dark:text-blue-400 opacity-70 hover:opacity-100 hover:bg-black/[0.08] dark:hover:bg-white/[0.1] transition-all duration-100"
              >
                <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
                  <circle cx="2" cy="5" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <circle cx="8" cy="2" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <circle cx="8" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <path d="M3.3 4.4L6.7 2.6M3.3 5.6L6.7 7.4" stroke="currentColor" strokeWidth="1.1"/>
                </svg>
              </button>
            ) : (
              <span className="shrink-0 opacity-40" title={markerTooltip(sharedPeople)}>
                <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
                  <circle cx="2" cy="5" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <circle cx="8" cy="2" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <circle cx="8" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.1"/>
                  <path d="M3.3 4.4L6.7 2.6M3.3 5.6L6.7 7.4" stroke="currentColor" strokeWidth="1.1"/>
                </svg>
              </span>
            ))}
            {(followRoot ?? (isExpanded ? undefined : followRootInside)) !== undefined && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); useFollowStore.getState().openDialog((followRoot ?? followRootInside) as string); }}
                title={DOT_TOOLTIP}
                aria-label={`${DOT_TOOLTIP}. Open updates.`}
                className="shrink-0 w-4 h-4 flex items-center justify-center rounded cursor-pointer opacity-90 hover:opacity-100 hover:bg-black/[0.08] dark:hover:bg-white/[0.1] transition-all duration-100"
              >
                <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-blue-500" />
              </button>
            )}
            {isRagExcluded && (
              <span className="shrink-0 opacity-40" title="Excluded from search">
                <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
                  <rect x="2" y="4" width="6" height="5" rx="1" stroke="currentColor" strokeWidth="1.2"/>
                  <path d="M3.5 4V3a1.5 1.5 0 013 0v1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </svg>
              </span>
            )}
            {note.source_type === "pdf" && (
              <span className="shrink-0 text-[9px] font-semibold tracking-wide text-red-400 opacity-70">PDF</span>
            )}
            {note.source_type === "docx" && (
              <span className="shrink-0 text-[9px] font-semibold tracking-wide text-blue-400 opacity-70">DOC</span>
            )}
            {note.source_type === "pptx" && (
              <span className="shrink-0 text-[9px] font-semibold tracking-wide text-orange-400 opacity-70">PPT</span>
            )}
          </>
        )}
      </div>

      {contextMenu && (
        <div
          ref={menuRef}
          style={{
            position: "fixed",
            left: contextMenu.x,
            ...(contextMenu.flip
              ? { bottom: window.innerHeight - contextMenu.y }
              : { top: contextMenu.y }),
          }}
          className="z-50 min-w-[180px] py-1 rounded-lg shadow-xl bg-idemora-bg-secondary border border-idemora-border max-h-56 overflow-y-auto"
        >
          <CtxItem label="New sub-note"        id="new-sub-note"         focused={focusedItem === "new-sub-note"}         onHover={() => setFocusedItem("new-sub-note")}         onClick={() => triggerItem("new-sub-note")} />
          <CtxItem label="Open in new tab"     id="open-in-new-tab"      focused={focusedItem === "open-in-new-tab"}      onHover={() => setFocusedItem("open-in-new-tab")}      onClick={() => triggerItem("open-in-new-tab")} />
          <CtxItem label="Open in split"       id="open-in-split"        focused={focusedItem === "open-in-split"}        onHover={() => setFocusedItem("open-in-split")}        onClick={() => triggerItem("open-in-split")} />
          <CtxItem label="Open in local graph" id="open-in-local-graph"  focused={focusedItem === "open-in-local-graph"}  onHover={() => setFocusedItem("open-in-local-graph")}  onClick={() => triggerItem("open-in-local-graph")} />
          <div className="my-1 border-t border-idemora-border" />
          <CtxItem label="Rename"              id="rename"               focused={focusedItem === "rename"}               onHover={() => setFocusedItem("rename")}               onClick={() => triggerItem("rename")} />
          {isRoot && (
            <CtxItem label={isPinned ? "Unpin" : "Pin to top"} id="pin" focused={focusedItem === "pin"} onHover={() => setFocusedItem("pin")} onClick={() => triggerItem("pin")} />
          )}
          <CtxItem 
            label={isBookmarked ? "Remove bookmark" : "Bookmark"} 
            id="bookmark" 
            focused={focusedItem === "bookmark"} 
            onHover={() => setFocusedItem("bookmark")} 
            onClick={() => triggerItem("bookmark")} 
          />
          {canShare && (
            <CtxItem label={sharedPeople !== undefined ? "Sharing..." : "Share..."} id="share" focused={focusedItem === "share"} onHover={() => setFocusedItem("share")} onClick={() => triggerItem("share")} />
          )}
          <div className="my-1 border-t border-idemora-border" />
          <CtxItem
            label={isRagExcluded ? "Include in search" : "Exclude from search"}
            id="rag-exclude"
            focused={focusedItem === "rag-exclude"}
            onHover={() => setFocusedItem("rag-exclude")}
            onClick={() => triggerItem("rag-exclude")}
          />
          <div className="my-1 border-t border-idemora-border" />
          <CtxItem label={multiCount > 1 ? `Move ${multiCount} notes` : "Move"} id="move"                 focused={focusedItem === "move"}                 onHover={() => setFocusedItem("move")}                 onClick={() => triggerItem("move")} suffix="›" />
          <div className="my-1 border-t border-idemora-border" />
          <CtxItem label={multiCount > 1 ? `Move ${multiCount} notes to Trash` : "Move to Trash"} id="trash"                focused={focusedItem === "trash"}                onHover={() => setFocusedItem("trash")}                onClick={() => triggerItem("trash")} danger />
        </div>
      )}

      {moveOpen && (
        <MoveNoteModal
          open={moveOpen}
          noteId={noteId}
          noteIds={moveIds ?? undefined}
          onClose={() => { setMoveOpen(false); setMoveIds(null); }}
        />
      )}

      {shareOpen && (
        <ShareDialog noteId={noteId} onClose={() => setShareOpen(false)} />
      )}

      {hasChildren && isExpanded && (
        <ul className="space-y-0.5 mt-0.5">
          {children.map((child: Note) => (
            <NoteTreeItem
              key={child.id}
              noteId={child.id}
              depth={depth + 1}
              flatOrderedIds={flatOrderedIds}
              lastSelectedIdRef={lastSelectedIdRef}
              focusedNoteId={focusedNoteId}
              setFocusedNoteId={setFocusedNoteId}
              sortOrder={sortOrder}
            />
          ))}
        </ul>
      )}

      <ConfirmModal
        open={confirmOpen}
        title="Move to Trash"
        message={
          trashIds
            ? `${trashIds.length} selected notes (and any sub-notes) will be moved to trash. You can restore them within 30 days.`
            : hasChildren
              ? `"${note.title}" has sub-notes. Move everything to trash?`
              : `"${note.title}" will be moved to trash. You can restore it within 30 days.`
        }
        confirmLabel="Move to Trash"
        danger
        onConfirm={async () => {
          const ids = trashIds;
          setConfirmOpen(false);
          setTrashIds(null);
          if (ids) { clearSelection(); await deleteNotes(ids); }
          else { await deleteNote(noteId); }
        }}
        onCancel={() => { setConfirmOpen(false); setTrashIds(null); }}
      />

      {ragExcludeOpen && (
      <div
        data-overlay-sentinel className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
        onClick={() => setRagExcludeOpen(false)}
      >
        <div
          className="w-[400px] rounded-lg bg-idemora-bg-primary border border-idemora-border shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-6 pt-6 pb-4">
            <p className="text-base font-medium text-idemora-text-normal mb-1">
              {isRagExcluded ? "Include in search" : "Exclude from search"}
            </p>
            <p className="text-sm text-idemora-text-muted leading-relaxed">
              "{note.title}" has {children.length} sub-note{children.length !== 1 ? "s" : ""}. What would you like to {isRagExcluded ? "re-include" : "exclude"}?
            </p>
          </div>
          <div className="flex flex-col gap-1.5 px-6 pb-6">
            <button
  onClick={() => {
    setRagExcludeOpen(false);
    setRagExcluded(noteId, isRagExcluded ? false : true, false).catch(console.error);
  }}
  className="w-full px-4 py-2.5 rounded-md text-sm text-left text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border hover:border-blue-500/40 hover:bg-blue-500/5 transition-colors duration-150"
>
  <span className="font-medium">This note only</span>
  <span className="block text-xs text-idemora-text-muted mt-0.5">
    {isRagExcluded ? "Sub-notes remain excluded" : "Sub-notes remain searchable"}
  </span>
            </button>
            <button
              onClick={() => {
                setRagExcludeOpen(false);
                setRagExcluded(noteId, isRagExcluded ? false : true, true).catch(console.error);
              }}
              className="w-full px-4 py-2.5 rounded-md text-sm text-left text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border hover:border-blue-500/40 hover:bg-blue-500/5 transition-colors duration-150"
            >
              <span className="font-medium">This note and all sub-notes</span>
              <span className="block text-xs text-idemora-text-muted mt-0.5">
                {isRagExcluded
                  ? `${children.length} sub-note${children.length !== 1 ? "s" : ""} will also be re-included`
                  : `${children.length} sub-note${children.length !== 1 ? "s" : ""} will also be excluded`}
              </span>
            </button>
            <button
              onClick={() => setRagExcludeOpen(false)}
              className="w-full px-4 py-2 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal transition-colors duration-150 mt-1"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    )}

      {/* Group picker modal */}
      <GroupPickerModal
        open={showGroupPicker}
        noteTitle={pendingBookmarkTitle}
        onClose={() => {
          setShowGroupPicker(false);
          setPendingBookmarkNoteId(null);
          setPendingBookmarkTitle("");
        }}
        onSelect={handleGroupSelect}
      />
    </div>
  );
}

function CtxItem({ label, focused, onHover, onClick, danger = false, suffix }: {
  label: string;
  id: ContextItemId;
  focused: boolean;
  onHover: () => void;
  onClick: () => void;
  danger?: boolean;
  suffix?: string;
}) {
  return (
    <button
      onMouseEnter={onHover}
      onClick={onClick}
      className={`w-full flex items-center justify-between px-3 py-1.5 text-sm transition-colors duration-100 ${
        danger
          ? focused ? "bg-red-500/10 text-red-400" : "text-red-400 hover:bg-red-500/10"
          : focused ? "bg-black/[0.06] dark:bg-white/[0.07] text-idemora-text-normal" : "text-idemora-text-muted hover:bg-black/[0.06] dark:hover:bg-white/[0.07]"
      }`}
    >
      {label}
      {suffix && <span className="text-idemora-text-faint ml-3 text-base leading-none">{suffix}</span>}
    </button>
  );
}