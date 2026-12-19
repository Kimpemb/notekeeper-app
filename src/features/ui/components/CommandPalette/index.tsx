// src/features/ui/components/CommandPalette/index.tsx
import { useEffect, useRef, useState, useMemo } from "react";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useVisibleNotes } from "@/features/sharing/hooks/useVisibleNotes";
import { shareActiveNote } from "@/features/sharing/lib/shareActiveNote";
import { useFollowStore } from "@/features/sharing/store/useFollowStore";
import { pickFollowRoot } from "@/features/sharing/lib/followView";
import type { Note } from "@/types";
import { toggleSubPageTree } from "@/features/editor/components/Editor/outlineMode";
import { copyNoteAsMarkdown, copySubPageTree, copyVaultTree } from "@/lib/exporters/copyMarkdown";

// ── Breadcrumb builder ────────────────────────────────────────────────────────
function buildBreadcrumb(noteId: string, notes: Note[]): string {
  const map = new Map(notes.map((n) => [n.id, n]));
  const parts: string[] = [];
  let current = map.get(noteId);
  while (current?.parent_id) {
    const parent = map.get(current.parent_id);
    if (!parent) break;
    parts.unshift(parent.title);
    current = parent;
  }
  if (parts.length === 0) return "";
  if (parts.length <= 2) return parts.join(" / ");
  return `${parts[0]} / … / ${parts[parts.length - 1]}`;
}

// ── Time helpers ──────────────────────────────────────────────────────────────
function getTodayStart(): number {
  const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime();
}
function getYesterdayStart(): number {
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 1); return d.getTime();
}

// ── Icons ─────────────────────────────────────────────────────────────────────
const NoteIcon = () => (
  <svg width="13" height="13" viewBox="0 0 12 12" fill="none" className="shrink-0 text-idemora-text-muted">
    <rect x="1.5" y="1" width="9" height="10" rx="1" stroke="currentColor" strokeWidth="1.1"/>
    <path d="M3.5 4h5M3.5 6.5h5M3.5 9h3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
  </svg>
);

const ActionIcon = ({ id }: { id: string }) => {
  if (id === "new-note") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M6.5 2v9M2 6.5h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
    </svg>
  );
  if (id === "new-note-new-tab") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M6.5 2v9M2 6.5h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
      <path d="M10 1h2v2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "open-in-new-tab") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <rect x="1" y="3" width="8" height="9" rx="1" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M5 1h7v7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "toggle-theme") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="6.5" cy="6.5" r="3" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M6.5 1v1.5M6.5 10.5V12M1 6.5h1.5M10.5 6.5H12" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
  if (id === "toggle-graph") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="7" cy="7" r="1.5" fill="currentColor"/>
      <circle cx="2.5" cy="4" r="1.5" fill="currentColor"/>
      <circle cx="11.5" cy="4" r="1.5" fill="currentColor"/>
      <circle cx="2.5" cy="10" r="1.5" fill="currentColor"/>
      <circle cx="11.5" cy="10" r="1.5" fill="currentColor"/>
      <path d="M7 7L2.5 4M7 7l4.5-3M7 7l-4.5 3M7 7l4.5 3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
    </svg>
  );
  if (id === "toggle-sidebar") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <rect x="1" y="1" width="12" height="12" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M5 1v12" stroke="currentColor" strokeWidth="1.2"/>
    </svg>
  );
  if (id === "daily-note") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <rect x="1.5" y="2.5" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
      <path d="M4.5 1.5v2M9.5 1.5v2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
      <path d="M1.5 5.5h11" stroke="currentColor" strokeWidth="1.1"/>
    </svg>
  );
  if (id === "reload-notes") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M1.5 6.5A5 5 0 1011.5 6.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
      <path d="M1.5 3.5v3h3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "toggle-backlinks") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M9 4H5a1 1 0 00-1 1v4a1 1 0 001 1h4a1 1 0 001-1V7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
      <path d="M7 2h4v4M11 2L7.5 5.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "toggle-outline") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M2 3.5h9M2 6.5h6M2 9.5h7.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
  if (id === "toggle-file-tree") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M1 3.5a1 1 0 011-1h3l1 1.5h6a1 1 0 011 1V11a1 1 0 01-1 1H2a1 1 0 01-1-1V3.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M4 8.5h3M4 6.5h5" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
    </svg>
  );
  if (id === "toggle-tips") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M7 6.5v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
      <circle cx="7" cy="4.5" r="0.7" fill="currentColor"/>
    </svg>
  );
  if (id === "toggle-similar") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="3" cy="10" r="1.8" stroke="currentColor" strokeWidth="1.2"/>
      <circle cx="10" cy="10" r="1.8" stroke="currentColor" strokeWidth="1.2"/>
      <circle cx="6.5" cy="3" r="1.8" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M4.6 8.8L5.8 4.6M8.4 8.8L7.2 4.6M4.7 10h3.6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
    </svg>
  );
  if (id === "open-local-graph") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="7" cy="7" r="1.5" fill="currentColor"/>
      <circle cx="2.5" cy="4" r="1.5" fill="currentColor"/>
      <circle cx="11.5" cy="4" r="1.5" fill="currentColor"/>
      <circle cx="2.5" cy="10" r="1.5" fill="currentColor"/>
      <circle cx="11.5" cy="10" r="1.5" fill="currentColor"/>
      <path d="M7 7L2.5 4M7 7l4.5-3M7 7l-4.5 3M7 7l4.5 3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
    </svg>
  );
  if (id === "summarize") return (
    <svg width="13" height="13" viewBox="0 0 11 11" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M1.5 2.5h8M1.5 5h6M1.5 7.5h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
  if (id === "explain") return (
    <svg width="13" height="13" viewBox="0 0 11 11" fill="none" className="shrink-0 text-idemora-text-muted">
      <circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M5.5 5v3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
      <circle cx="5.5" cy="3.5" r="0.6" fill="currentColor"/>
    </svg>
  );
  if (id === "open-shortcuts") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <rect x="1" y="2.5" width="4" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.1"/>
      <rect x="7" y="2.5" width="5" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.1"/>
      <rect x="1" y="7.5" width="5" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.1"/>
      <rect x="8" y="7.5" width="4" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.1"/>
    </svg>
  );
  if (id === "toggle-ai-chat") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M2 2h10a1 1 0 011 1v6a1 1 0 01-1 1H8l-3 2v-2H2a1 1 0 01-1-1V3a1 1 0 011-1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M4.5 6.5h5M4.5 4.5h3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
    </svg>
  );
  if (id === "export-all") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <rect x="1" y="1" width="11" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M4 6.5h5M4 4.5h5M4 8.5h3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
  if (id === "export-json" || id === "export-md" || id === "export-pdf" || id === "export-docx") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M2 1h6l3 3v8H2V1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M8 1v3h3" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M6.5 5.5v4M4.5 7.5l2 2 2-2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "import") return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M2 1h6l3 3v8H2V1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M8 1v3h3" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
      <path d="M6.5 9.5v-4M4.5 7.5l2-2 2 2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
  if (id === "voice-typing") return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" className="shrink-0 text-idemora-text-muted">
      <path d="M7 1C5.9 1 5 1.9 5 3v3c0 1.1.9 2 2 2s2-.9 2-2V3c0-1.1-.9-2-2-2z" stroke="currentColor" strokeWidth="1.2" fill="none"/>
      <path d="M11 6v1c0 2.2-1.8 4-4 4s-4-1.8-4-4V6M7 11v2M4 13h6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
  return null;
};

// ── Types ─────────────────────────────────────────────────────────────────────
interface ActionItem { kind: "action"; id: string; label: string; hint: string; action: () => void; }

// ── Section label ─────────────────────────────────────────────────────────────
function SectionLabel({ label }: { label: string }) {
  return (
    <p className="px-4 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-idemora-text-muted select-none">
      {label}
    </p>
  );
}

// ── Highlight matching chars ──────────────────────────────────────────────────
function highlightMatch(text: string, q: string) {
  if (!q.trim()) return <span>{text}</span>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <span>{text}</span>;
  return (
    <span>
      {text.slice(0, idx)}
      <span className="text-blue-400 font-semibold">{text.slice(idx, idx + q.length)}</span>
      {text.slice(idx + q.length)}
    </span>
  );
}

// ── Note row ──────────────────────────────────────────────────────────────────
function NoteRow({
  note, isSelected, query, notes, onClick, onMouseEnter, refCallback,
}: {
  note: Note; index: number; isSelected: boolean; query: string;
  notes: Note[]; onClick: () => void; onMouseEnter: () => void;
  refCallback: (el: HTMLLIElement | null) => void;
}) {
  return (
    <li
      ref={refCallback}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
      className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors duration-100 ${
        isSelected ? "bg-blue-500/10" : "hover:bg-black/6 dark:hover:bg-white/7"
      }`}
    >
      <NoteIcon />
      <div className="flex-1 min-w-0 flex items-baseline gap-2">
        <span className="text-base text-idemora-text-normal truncate shrink-0">
          {highlightMatch(note.title, query)}
        </span>
        {buildBreadcrumb(note.id, notes) && (
          <span className="text-sm text-idemora-text-muted truncate">
            — {buildBreadcrumb(note.id, notes)}
          </span>
        )}
      </div>
      {isSelected && (
        <kbd className="text-sm text-idemora-text-faint bg-idemora-bg-primary px-1.5 py-0.5 rounded font-mono shrink-0">↵</kbd>
      )}
    </li>
  );
}

// ── Shortcuts reference (shown in right panel) ────────────────────────────────
const SHORTCUTS = [
  { label: "Command palette",         keys: ["Ctrl", "K"] },
  { label: "New note in new tab",     keys: ["Ctrl", "N"] },
  { label: "New sub-note in new tab", keys: ["Ctrl", "Shift", "N"] },
  { label: "New notepad",             keys: ["Ctrl", "Alt", "N"] },
  { label: "Close tab",               keys: ["Ctrl", "W"] },
  { label: "Reopen closed tab",       keys: ["Ctrl", "Shift", "T"] },
  { label: "Next tab",                keys: ["Ctrl", "Tab"] },
  { label: "Previous tab",            keys: ["Ctrl", "Shift", "Tab"] },
  { label: "Toggle sidebar",          keys: ["Ctrl", "\\"] },
  { label: "Search notes",            keys: ["Ctrl", "F"] },
  { label: "New tab",                 keys: ["Ctrl", "T"] },
  { label: "Toggle graph",            keys: ["Ctrl", "Shift", "G"] },
  { label: "Toggle tips",             keys: ["Ctrl", "Shift", "I"] },
  { label: "Reload notes",            keys: ["Ctrl", "Shift", "L"] },
  { label: "Go back",                 keys: ["Ctrl", "["] },
  { label: "Go forward",              keys: ["Ctrl", "]"] },
  { label: "Find & replace",          keys: ["Ctrl", "H"] },
  { label: "Toggle backlinks",        keys: ["Ctrl", ";"] },
  { label: "Toggle outline",          keys: ["Ctrl", "'"] },
  { label: "Toggle sub-page tree",    keys: ["Ctrl", "Shift", "O"] },
  { label: "Toggle similar notes",    keys: ["Ctrl", "Shift", "S"] },
  { label: "Open local graph",        keys: ["Ctrl", "G"] },
  { label: "Summarize note",          keys: ["Ctrl", "Shift", "U"] },
  { label: "Explain note",            keys: ["Ctrl", "Shift", "E"] },
  { label: "Toggle AI chat",          keys: ["Ctrl", "Shift", "A"] },
  { label: "Toggle Shared with me",   keys: ["Ctrl", "Shift", "M"] },
  { label: "Share open note",         keys: ["Ctrl", "Shift", "D"] },
  { label: "Keyboard shortcuts",      keys: ["Ctrl", "Shift", "?"] },
  { label: "Voice typing",            keys: ["Win+H", "Fn twice"] },
];

// ── Main component ────────────────────────────────────────────────────────────
export function CommandPalette() {
  const paletteOpen        = useUIStore((s) => s.paletteOpen);
  const closePalette       = useUIStore((s) => s.closePalette);
  const toggleTheme        = useUIStore((s) => s.toggleTheme);
  const theme              = useUIStore((s) => s.theme);
  const toggleFileTree     = useUIStore((s) => s.toggleFileTree);
  const toggleTips         = useUIStore((s) => s.toggleTips);
  const toggleSidebarPanel = useUIStore((s) => s.toggleSidebarPanel);
  const openShortcuts      = useUIStore((s) => s.openShortcuts);
  const openImport         = useUIStore((s) => s.openImport);
  const createNote = useNoteStore((s) => s.createNote);
  const exportHandlers     = useUIStore((s) => s.exportHandlers);
  const graphOpen          = useUIStore((s) => s.graphOpen);
  const openGraph          = useUIStore((s) => s.openGraph);
  const closeGraph         = useUIStore((s) => s.closeGraph);
  const activeNoteId       = useNoteStore((s) => s.activeNoteId);
  const notes              = useVisibleNotes();
  const visitedNoteIds     = useNoteStore((s) => s.visitedNoteIds);
  const setActiveNote      = useNoteStore((s) => s.setActiveNote);
  const loadNotes          = useNoteStore((s) => s.loadNotes);
  const activePaneId       = useUIStore((s) => s.activePaneId);
  const createOrOpenDailyNote = useNoteStore((s) => s.createOrOpenDailyNote);
  const replaceTab = useUIStore((s) => s.replaceTab);
const replacePane2Tab = useUIStore((s) => s.replacePane2Tab);

  const [query, setQuery]                   = useState("");
  const [selectedNote, setSelectedNote]     = useState(0);
  const [selectedAction, setSelectedAction] = useState(0);
  const [activeSide, setActiveSide]         = useState<"notes" | "actions">("notes");

  const inputRef       = useRef<HTMLInputElement>(null);
  const panelRef       = useRef<HTMLDivElement>(null);
  const noteItemRefs   = useRef<(HTMLLIElement | null)[]>([]);
  const actionItemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (paletteOpen) {
      setQuery(""); setSelectedNote(0); setSelectedAction(0); setActiveSide("notes");
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    function handleMouseDown(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) closePalette();
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [paletteOpen, closePalette]);

  useEffect(() => {
    if (!paletteOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [paletteOpen, closePalette]);

  useEffect(() => {
    noteItemRefs.current[selectedNote]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedNote]);

  useEffect(() => {
    actionItemRefs.current[selectedAction]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedAction]);

  // ── Actions ──────────────────────────────────────────────────────────────────
  const actions: ActionItem[] = useMemo(() => [
    {
      kind: "action", id: "new-note", label: "New Note", hint: "Ctrl+N",
      action: () => { closePalette(); createNote(); },
    },
    {
      kind: "action", id: "new-notepad", label: "New Notepad", hint: "Local only, hidden from AI",
      action: () => {
        closePalette();
        createNote({ title: "Notepad", source_type: "notepad", rag_excluded: 1 });
      },
    },
    {
      kind: "action", id: "new-note-new-tab", label: "New Note in New Tab", hint: "Ctrl+Shift+N",
      action: () => {
        closePalette();
        window.dispatchEvent(new CustomEvent("idemora:new-note-new-tab"));
      },
    },
    {
      kind: "action", id: "open-in-new-tab", label: "Open Current Note in New Tab", hint: "",
      action: () => {
        if (activeNoteId) useUIStore.getState().openTab(activeNoteId);
        closePalette();
      },
    },
    {
      kind: "action", id: "daily-note", label: "Open Today's Note", hint: "Daily",
      action: async () => { closePalette(); await createOrOpenDailyNote(); },
    },
    {
      kind: "action", id: "toggle-sidebar", label: "Toggle Sidebar", hint: "Ctrl+\\",
      action: () => { toggleSidebarPanel("notes"); closePalette(); },
    },
    {
      kind: "action", id: "toggle-graph", label: graphOpen ? "Close Graph View" : "Open Graph View", hint: "Ctrl+Shift+G",
      action: () => { graphOpen ? closeGraph() : openGraph(); closePalette(); },
    },
    {
      kind: "action", id: "toggle-backlinks", label: "Toggle Backlinks", hint: "Ctrl+;",
      action: () => { 
        const paneId = useUIStore.getState().activePaneId;
        const { backlinksOpen, openBacklinks, closeBacklinks } = useUIStore.getState();
        backlinksOpen(paneId) ? closeBacklinks(paneId) : openBacklinks(paneId);
        closePalette(); 
      },
    },
    {
      kind: "action", id: "toggle-outline", label: "Toggle Outline", hint: "Ctrl+'",
      action: () => { 
        const paneId = useUIStore.getState().activePaneId;
        const { outlineOpen, openOutline, closeOutline } = useUIStore.getState();
        outlineOpen(paneId) ? closeOutline(paneId) : openOutline(paneId);
        closePalette(); 
      },
    },
    {
      kind: "action", id: "toggle-subpage-tree", label: "Toggle Sub-page Tree", hint: "Ctrl+Shift+O",
      action: () => {
        toggleSubPageTree(useUIStore.getState().activePaneId);
        closePalette();
      },
    },
    {
      kind: "action", id: "copy-note-md", label: "Copy Current Note as Markdown", hint: "",
      action: async () => { closePalette(); await copyNoteAsMarkdown(); },
    },
    {
      kind: "action", id: "copy-subpage-tree", label: "Copy Sub-page Tree as Markdown", hint: "",
      action: async () => { closePalette(); await copySubPageTree(); },
    },
    {
      kind: "action", id: "copy-vault-tree", label: "Copy Vault Tree as Markdown", hint: "",
      action: async () => { closePalette(); await copyVaultTree(); },
    },
    {
      kind: "action", id: "toggle-file-tree", label: "Toggle File Tree", hint: "",
      action: () => { toggleFileTree(useUIStore.getState().activePaneId); closePalette(); },
    },
    {
      kind: "action", id: "toggle-tips", label: "Toggle Tips Panel", hint: "Ctrl+Shift+I",
      action: () => { toggleTips(); closePalette(); },
    },
    {
      kind: "action", id: "share-note", label: "Share Note...", hint: "Ctrl+Shift+D",
      action: () => { closePalette(); shareActiveNote(); },
    },
    {
      kind: "action", id: "toggle-shared", label: "Toggle Shared with me", hint: "Ctrl+Shift+M",
      action: () => {
        const { sharedOpen, openShared, closeShared } = useUIStore.getState();
        if (sharedOpen) closeShared();
        else openShared();
        closePalette();
      },
    },
    {
      kind: "action", id: "check-follow", label: "Check sources for updates", hint: "",
      action: () => { closePalette(); void useFollowStore.getState().check("manual"); },
    },
    {
      kind: "action", id: "show-follow", label: "Show updates from sources", hint: "",
      action: () => {
        closePalette();
        const f = useFollowStore.getState();
        const root = pickFollowRoot(useNoteStore.getState().activeNoteId, f.rows, f.views);
        if (root) f.openDialog(root);
      },
    },
    {
      kind: "action", id: "toggle-similar", label: "Toggle Similar Notes", hint: "Ctrl+Shift+S",
      action: () => { 
        const paneId = useUIStore.getState().activePaneId;
        const { similarOpen, openSimilar, closeSimilar } = useUIStore.getState();
        similarOpen(paneId) ? closeSimilar(paneId) : openSimilar(paneId);
        closePalette(); 
      },
    },
    {
      kind: "action", id: "open-local-graph", label: "Open Local Graph", hint: "Ctrl+G",
      action: () => { window.dispatchEvent(new CustomEvent("idemora:open-local-graph")); closePalette(); },
    },
    {
      kind: "action", id: "summarize", label: "Summarize Note", hint: "Ctrl+Shift+U",
      action: () => { window.dispatchEvent(new CustomEvent("idemora:ai-action", { detail: { action: "summarize" } })); closePalette(); },
    },
    {
      kind: "action", id: "explain", label: "Explain Note", hint: "Ctrl+Shift+E",
      action: () => { window.dispatchEvent(new CustomEvent("idemora:ai-action", { detail: { action: "explain" } })); closePalette(); },
    },
    {
      kind: "action", id: "toggle-ai-chat", label: "Toggle AI Chat", hint: "Ctrl+Shift+A",
      action: () => {
        const { activePaneId, chatOpen1, chatOpen2, openChat, closeChat } = useUIStore.getState();
        const chatOpen = activePaneId === 2 ? chatOpen2 : chatOpen1;
        chatOpen ? closeChat(activePaneId) : openChat(activePaneId);
        closePalette();
      },
    },
    {
      kind: "action", id: "toggle-theme", label: theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode", hint: "",
      action: () => { toggleTheme(); closePalette(); },
    },
    {
      kind: "action", id: "reload-notes", label: "Reload Notes", hint: "Ctrl+Shift+L",
      action: async () => {
        closePalette();
        useUIStore.getState().setRefreshStatus("reloading");
        await loadNotes();
        useUIStore.getState().setRefreshStatus("reloaded");
      },
    },
    {
      kind: "action", id: "voice-typing", label: "Voice Typing", hint: "Win+H / Fn twice",
      action: () => {
        closePalette();
        const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
        const shortcut = isMac ? "Press Fn twice" : "Press Win+H";
        alert(`${shortcut} to start dictation`);
      },
    },
    {
      kind: "action", id: "open-shortcuts", label: "Keyboard Shortcuts", hint: "Ctrl+Shift+?",
      action: () => { openShortcuts(); closePalette(); },
    },
    {
      kind: "action", id: "import", label: "Import Notes", hint: ".json · .md",
      action: () => { openImport(); closePalette(); },
    },
    {
      kind: "action", id: "export-all", label: "Export All Notes as JSON", hint: "",
      action: async () => { await exportHandlers?.exportAll(); closePalette(); },
    },
    {
      kind: "action", id: "export-json", label: "Export Current Note as JSON", hint: "",
      action: async () => { await exportHandlers?.exportNoteJson(); closePalette(); },
    },
    {
      kind: "action", id: "export-md", label: "Export Current Note as Markdown", hint: "",
      action: async () => { await exportHandlers?.exportNoteMarkdown(); closePalette(); },
    },
    {
      kind: "action", id: "export-pdf", label: "Export Current Note as PDF", hint: "",
      action: async () => { await exportHandlers?.exportNotePdf(); closePalette(); },
    },
    {
      kind: "action", id: "export-docx", label: "Export Current Note as Word Document", hint: "",
      action: async () => { await exportHandlers?.exportNoteDocx(); closePalette(); },
    },
  ], [
    theme, closePalette, createNote, toggleTheme, 
    toggleFileTree, toggleSidebarPanel, toggleTips, openShortcuts, openImport,
    exportHandlers, activeNoteId, graphOpen, openGraph, closeGraph, loadNotes, createOrOpenDailyNote,
  ]);

  // ── Recent notes split by Today / Yesterday ───────────────────────────────
  const { todayNotes, yesterdayNotes } = useMemo(() => {
    const todayStart     = getTodayStart();
    const yesterdayStart = getYesterdayStart();

    const visited = visitedNoteIds
      .map((id) => notes.find((n) => n.id === id))
      .filter((n): n is Note => !!n && !n.deleted_at);

    const seen = new Set<string>();
    const deduped = visited.filter((n) => { if (seen.has(n.id)) return false; seen.add(n.id); return true; });

    return {
      todayNotes:     deduped.filter((n) => n.updated_at >= todayStart).slice(0, 8),
      yesterdayNotes: deduped.filter((n) => n.updated_at >= yesterdayStart && n.updated_at < todayStart).slice(0, 4),
    };
  }, [visitedNoteIds, notes]);

  const recentNotes = useMemo(() => [...todayNotes, ...yesterdayNotes], [todayNotes, yesterdayNotes]);

  // ── Search ────────────────────────────────────────────────────────────────
  const searchedNotes = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    return notes
      .filter((n) => !n.deleted_at && n.title.toLowerCase().includes(trimmed))
      .sort((a, b) => {
        const aT = a.title.toLowerCase();
        const bT = b.title.toLowerCase();
        if (aT === trimmed && bT !== trimmed) return -1;
        if (bT === trimmed && aT !== trimmed) return 1;
        if (aT.startsWith(trimmed) && !bT.startsWith(trimmed)) return -1;
        if (bT.startsWith(trimmed) && !aT.startsWith(trimmed)) return 1;
        return b.updated_at - a.updated_at;
      })
      .slice(0, 20);
  }, [query, notes]);

  const filteredActions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return actions;
    return actions.filter((a) =>
      a.label.toLowerCase().includes(trimmed) || a.hint.toLowerCase().includes(trimmed)
    );
  }, [query, actions]);

  const noteList = query.trim() ? searchedNotes : recentNotes;

  function openNote(noteId: string) {
  if (activePaneId === 2) {
    replacePane2Tab(noteId);  // Change from openTabInPane2 to replacePane2Tab
  } else {
    replaceTab(noteId);       // Add this - update UI store tab
    setActiveNote(noteId);    // Keep this for nav history
  }
  closePalette();
}

  function handleInputKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Tab") {
      e.preventDefault();
      setActiveSide((s) => s === "notes" ? "actions" : "notes");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (activeSide === "notes") setSelectedNote((s) => Math.min(s + 1, noteList.length - 1));
      else setSelectedAction((s) => Math.min(s + 1, filteredActions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (activeSide === "notes") setSelectedNote((s) => Math.max(s - 1, 0));
      else setSelectedAction((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeSide === "notes") {
        const note = noteList[selectedNote];
        if (note) openNote(note.id);
      } else {
        filteredActions[selectedAction]?.action();
      }
    }
  }

  if (!paletteOpen) return null;

  const isSearching = !!query.trim();

  return (
    <div data-overlay-sentinel className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] px-4 sm:px-6 lg:px-0">
      <div
        ref={panelRef}
        className="relative w-full max-w-5xl h-[85vh] rounded-t-xl overflow-hidden bg-idemora-bg-secondary border-t border-x border-idemora-border shadow-2xl flex flex-col"
      >
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-idemora-border shrink-0">
          <svg className="shrink-0 text-idemora-text-muted" width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="6" cy="6" r="4" stroke="currentColor" strokeWidth="1.4"/>
            <path d="M10 10l3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSelectedNote(0); setSelectedAction(0); }}
            onKeyDown={handleInputKeyDown}
            placeholder="Search notes or run a command…"
            className="flex-1 bg-transparent outline-none text-base text-idemora-text-normal placeholder-idemora-text-faint"
          />
          {query && (
            <button
              onClick={() => { setQuery(""); setSelectedNote(0); setSelectedAction(0); inputRef.current?.focus(); }}
              className="text-idemora-text-muted hover:text-idemora-text-normal transition-colors duration-75"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            </button>
          )}
          <kbd className="text-sm text-idemora-text-faint bg-idemora-bg-primary px-1.5 py-0.5 rounded font-mono">ESC</kbd>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0 divide-x divide-idemora-border">

          {/* LEFT: Notes */}
          <div
            className={`flex flex-col w-1/2 min-h-0 ${activeSide === "notes" ? "" : "opacity-60"}`}
            onMouseEnter={() => setActiveSide("notes")}
          >
            <div className="flex-1 overflow-y-auto">
              {isSearching ? (
                <>
                  <SectionLabel label="Notes" />
                  {searchedNotes.length === 0 && (
                    <p className="px-4 py-6 text-sm text-idemora-text-muted text-center">
                      No notes matching "{query}"
                    </p>
                  )}
                  <ul>
                    {searchedNotes.map((note, i) => (
                      <NoteRow
                        key={note.id} note={note} index={i} query={query} notes={notes}
                        isSelected={activeSide === "notes" && i === selectedNote}
                        onClick={() => openNote(note.id)}
                        onMouseEnter={() => setSelectedNote(i)}
                        refCallback={(el) => { noteItemRefs.current[i] = el; }}
                      />
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  {todayNotes.length > 0 && (
                    <>
                      <SectionLabel label="Today" />
                      <ul>
                        {todayNotes.map((note, i) => (
                          <NoteRow
                            key={note.id} note={note} index={i} query="" notes={notes}
                            isSelected={activeSide === "notes" && i === selectedNote}
                            onClick={() => openNote(note.id)}
                            onMouseEnter={() => setSelectedNote(i)}
                            refCallback={(el) => { noteItemRefs.current[i] = el; }}
                          />
                        ))}
                      </ul>
                    </>
                  )}
                  {yesterdayNotes.length > 0 && (
                    <>
                      <SectionLabel label="Yesterday" />
                      <ul>
                        {yesterdayNotes.map((note, i) => {
                          const globalIndex = todayNotes.length + i;
                          return (
                            <NoteRow
                              key={note.id} note={note} index={globalIndex} query="" notes={notes}
                              isSelected={activeSide === "notes" && globalIndex === selectedNote}
                              onClick={() => openNote(note.id)}
                              onMouseEnter={() => setSelectedNote(globalIndex)}
                              refCallback={(el) => { noteItemRefs.current[globalIndex] = el; }}
                            />
                          );
                        })}
                      </ul>
                    </>
                  )}
                  {todayNotes.length === 0 && yesterdayNotes.length === 0 && (
                    <p className="px-4 py-6 text-sm text-idemora-text-muted text-center">
                      No recent notes
                    </p>
                  )}
                </>
              )}
            </div>
          </div>

          {/* RIGHT: Actions + Shortcuts */}
          <div
            className={`flex flex-col w-1/2 min-h-0 ${activeSide === "actions" ? "" : "opacity-60"}`}
            onMouseEnter={() => setActiveSide("actions")}
          >
            <div className="border-b border-idemora-border overflow-y-auto" style={{ maxHeight: "55%" }}>
              <SectionLabel label="Commands" />
              <ul>
                {filteredActions.map((action, i) => {
                  const isSelected = activeSide === "actions" && i === selectedAction;
                  return (
                    <li key={action.id}>
                      <button
                        ref={(el) => { actionItemRefs.current[i] = el; }}
                        onMouseEnter={() => setSelectedAction(i)}
                        onClick={() => action.action()}
                        className={`w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer transition-colors duration-100 ${
                          isSelected ? "bg-blue-500/10" : "hover:bg-black/6 dark:hover:bg-white/7"
                        }`}
                      >
                        <ActionIcon id={action.id} />
                        <span className="flex-1 text-base text-idemora-text-normal truncate">{action.label}</span>
                        <span className="text-xs text-idemora-text-faint shrink-0">{action.hint}</span>
                        {isSelected && (
                          <kbd className="text-sm text-idemora-text-faint bg-idemora-bg-primary px-1.5 py-0.5 rounded font-mono shrink-0 ml-1">↵</kbd>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex-1 overflow-y-auto">
              <SectionLabel label="Shortcuts" />
              <ul className="pb-2">
                {SHORTCUTS.map((s) => (
                  <li key={s.label} className="flex items-center justify-between px-4 py-2">
                    <span className="text-sm text-idemora-text-muted">{s.label}</span>
                    <div className="flex items-center gap-1">
                      {s.keys.map((k) => (
                        <kbd key={k} className="text-xs text-idemora-text-faint bg-idemora-bg-primary px-1.5 py-0.5 rounded font-mono">{k}</kbd>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 flex justify-end items-center gap-4 px-4 py-2 border-t border-idemora-border">
          <span className="text-[10px] text-idemora-text-faint flex items-center gap-1">
            <kbd className="bg-idemora-bg-primary text-idemora-text-muted px-1 py-0.5 rounded font-mono">↑↓</kbd> navigate
          </span>
          <span className="text-[10px] text-idemora-text-faint flex items-center gap-1">
            <kbd className="bg-idemora-bg-primary text-idemora-text-muted px-1 py-0.5 rounded font-mono">Tab</kbd> switch side
          </span>
          <span className="text-[10px] text-idemora-text-faint flex items-center gap-1">
            <kbd className="bg-idemora-bg-primary text-idemora-text-muted px-1 py-0.5 rounded font-mono">↵</kbd> open
          </span>
          <span className="text-[10px] text-idemora-text-faint flex items-center gap-1">
            <kbd className="bg-idemora-bg-primary text-idemora-text-muted px-1 py-0.5 rounded font-mono">ESC</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}