// src/features/editor/components/Editor/index.tsx
//
// ARCHITECTURE NOTE — why no setContent:
// TipTap 3 calls flushSync() during NodeView mount inside a React passive effect.
// React 18 forbids this. Fix: key the editor on noteId so each navigation remounts
// a fresh instance with content passed at construction time — setContent is never
// called after mount.
//
// EXCEPTION — idemora:content-updated:
// When the graph writes a noteLink directly to the DB (drag-to-link), it dispatches
// this event with the new content. The editor must reload its TipTap state so that
// subsequent autosaves include the injected link rather than overwriting it with
// stale in-memory content. suppressSave is set for the reload window so the
// debounce doesn't fire during the transition.

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Extension, type Editor as TiptapEditor } from "@tiptap/core";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { consumeBodyFocus } from "@/features/ui/lib/bodyFocusIntent";
import { finishBlankHandoff, isBlankHandoffActive } from "@/features/ui/lib/blankHandoff";
import { useAutoSave } from "@/features/editor/hooks/useAutoSave";
import { useHydratedNote } from "@/features/editor/hooks/useHydratedNote";
import { useAppSettings } from "@/features/ui/store/useAppSettings";
import { syncBacklinks } from "@/features/notes/db/queries";
import { NoteLink } from "./NoteLink";
import { NoteLinkSuggest } from "./NoteLinkSuggest";
import { SimilarNotesPanel } from "./SimilarNotesPanel";
import { StatusBar } from "./StatusBar";
import { VersionHistory } from "./VersionHistory";
import { SlashMenu } from "./SlashMenu";
import { FindReplace, buildFindReplacePlugin } from "./FindReplace";
import { TableControls } from "./TableControls";
import { TagBar } from "./TagBar";
import { SubPagesSection } from "./SubPagesSection";
import { SubPageNode, SubPageSelectAllExtension } from "./SubPageNode";
import { UndoRedoScrollExtension } from "./undoRedoScroll";
import { buildInitialContent, syncSubPagesIntoEditor } from "./subPageSync";
import { PDFLinkNode } from "./PDFLinkNode";
import { FrontmatterEditor } from "./FrontmatterEditor";
import { readTaskListSortState, type TaskListSortState } from "./taskListSort";
import { BlockRefSuggest } from "./BlockRefSuggest";
import { useDragReorder } from "@/features/editor/hooks/useDragReorder";
import { Breadcrumb } from "./Breadcrumb";
import { NoteActionsMenu } from "./NoteActionsMenu";
import { ShareButton } from "@/features/sharing/components/ShareButton";
import { FollowChip } from "@/features/sharing/components/follow/FollowChip";
import { enqueueNoteForIndexing } from "@/features/ai/lib/indexer"
import { DateChipExtension, DateChipDeletionWatcher } from "./DateChipExtension";
import { markSubPageInserted } from "@/features/editor/components/Editor/subPageFresh";

import {
  CodeBlock, Callout, CheckList, CheckItem, Toggle, ToggleSummary, ToggleBody,
  EditorTable, TableRow, TableHeader, TableCell,
  TaskItemExitExtension, ToggleKeyboardExtension, EmptyLinePlaceholderExtension,
  SlashPlaceholderExtension, OrderedListBackspaceExtension, CodeBlockSelectAllExtension,
  ListSelectAllExtension, createFindReplaceShortcutExtension, ImageExtension, AttachmentExtension,
  TaskListSortExtension,
  CodeBlockBackspaceExtension,
  BlockIdExtension,
  BlockRefNode,
  DataviewNode, Color, TextStyle, MultiHighlight,
  MarkdownPasteExtension,
  PasteNoScrollExtension,
  Mathematics,
} from "./extensions";

import {
  extractNoteLinkIds, scrollToHeadingText, scrollToQuery,
  buildSearchHighlightPlugin, getScrollContainer, clearSearchHighlight,
} from "./editorUtils";
import {
  pickImageFile, readImageFile, saveImage,
  pickAttachmentFile, readImageFile as readFileBytes, saveAttachment,
} from "@/lib/tauri/fs";

interface BubblePos { top: number; left: number; }

function LastEdited({ timestamp }: { timestamp: number }) {
  const [formatted, setFormatted] = useState<string>("");

  useEffect(() => {
    const update = () => {
      const now = Date.now();
      const diff = now - timestamp;
      const minutes = Math.floor(diff / 60000);
      const hours = Math.floor(diff / 3600000);
      const days = Math.floor(diff / 86400000);

      if (minutes < 1) setFormatted("Edited just now");
      else if (minutes < 60) setFormatted(`Edited ${minutes} minute${minutes === 1 ? "" : "s"} ago`);
      else if (hours < 24) setFormatted(`Edited ${hours} hour${hours === 1 ? "" : "s"} ago`);
      else if (days < 7) setFormatted(`Edited ${days} day${days === 1 ? "" : "s"} ago`);
      else setFormatted(new Date(timestamp).toLocaleDateString());
    };

    update();
    const interval = setInterval(update, 60000);
    return () => clearInterval(interval);
  }, [timestamp]);

  return (
    <div className="flex items-center gap-1.5 text-xs text-idemora-text-muted mb-4">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="opacity-60">
        <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1.2"/>
        <polyline points="6 3 6 6 8 8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
      <span>{formatted}</span>
    </div>
  );
}

async function uploadImageFromDisk(): Promise<{ path: string; name: string } | null> {
  const filePath = await pickImageFile();
  if (!filePath) return null;
  const bytes      = await readImageFile(filePath);
  const fileName   = filePath.split(/[\\/]/).pop() ?? "image.png";
  const ext        = fileName.split(".").pop()?.toLowerCase() ?? "png";
  const base       = fileName.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 40);
  const uniqueName = `${base}_${Date.now()}.${ext}`;
  const savedPath  = await saveImage(uniqueName, bytes);
  return { path: savedPath, name: fileName };
}

import { getSavedScrollFast, saveScroll, flushScroll } from "@/features/notes/lib/positionMemory";
import { bootMark } from "@/lib/bootProfiler";

interface EditorProps {
  noteId: string;
  paneId: 1 | 2;
  initialScrollTop?: number;
  onScrollChange?: (scrollTop: number) => void;
}


// The editor is only created once the note's content is in the store. A blank editor on
// screen is never safe: it can be clicked and typed into, and then saved over the note.
export function Editor(props: EditorProps) {
  const ready = useHydratedNote(props.noteId);
  const startTop = useStartScroll(props.noteId, props.initialScrollTop ?? 0);
  if (!ready || startTop === null) return null;
  return <LoadedEditor {...props} initialScrollTop={startTop} />;
}

// Where the note should open. null only while the saved position is being read (at most
// ~150 ms, and in parallel with the content load), so the editor never paints at the top first.
function useStartScroll(noteId: string, memoryTop: number): number | null {
  const [top, setTop] = useState<number | null>(() => {
    const ui = useUIStore.getState();
    // Arriving from a search result or heading link: that scroll wins.
    if (ui.pendingScrollHeading || ui.pendingScrollQuery) return 0;
    return memoryTop > 0 ? memoryTop : null;
  });
  useEffect(() => {
    if (top !== null) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => getSavedScrollFast(noteId))
      .catch(() => 0)
      .then((v) => { if (!cancelled) setTop(v); });
    return () => { cancelled = true; };
  }, [noteId, top]);
  return top;
}

function LoadedEditor({ noteId, paneId, initialScrollTop = 0, onScrollChange }: EditorProps) {
  const note = useNoteStore(useCallback((s) =>
    s.notes.find((n) => n.id === noteId) ?? s.trashedNotes.find((n) => n.id === noteId) ?? null
  , [noteId]));
  const notes         = useNoteStore((s) => s.notes);
  const updateNote    = useNoteStore((s) => s.updateNote);
  const setActiveNote = useNoteStore((s) => s.setActiveNote);
  const dbSettled      = useNoteStore((s) => s.dbSettled);

  // Nav — pane 1
  const paneGoBack        = useUIStore((s) => s.paneGoBack);
  const paneGoForward     = useUIStore((s) => s.paneGoForward);
  const canGoBack         = useUIStore((s) => s.paneCanGoBack(paneId));
  const canGoForward      = useUIStore((s) => s.paneCanGoForward(paneId));

  // Nav — pane 2
 

 

  const pane1ActiveNoteId = useUIStore((s) => s.activeTabNoteId());
  const pane2ActiveNoteId = useUIStore((s) => s.paneActiveNoteId(2));
  const activePaneId      = useUIStore((s) => s.activePaneId);

  const isActiveTab = paneId === 1
    ? pane1ActiveNoteId === noteId
    : pane2ActiveNoteId === noteId;

  const showEditorButtons = isActiveTab && activePaneId === paneId;

  const mySimilarOpen        = useUIStore((s) => paneId === 1 ? s.pane1SimilarOpen        : s.pane2SimilarOpen);
  const myVersionHistoryOpen = useUIStore((s) => paneId === 1 ? s.pane1VersionHistoryOpen : s.pane2VersionHistoryOpen);

  const openGraphForNote  = useUIStore((s) => s.openGraphForNote);

  const pendingScrollHeading    = useUIStore((s) => s.pendingScrollHeading);
  const setPendingScrollHeading = useUIStore((s) => s.setPendingScrollHeading);
  const pendingScrollQuery      = useUIStore((s) => s.pendingScrollQuery);
  const setPendingScrollQuery   = useUIStore((s) => s.setPendingScrollQuery);
  const pendingScrollIndex      = useUIStore((s) => s.pendingScrollIndex);
   

  const spellCheck = useAppSettings((s) => s.settings.spellCheck);

  const titleRef            = useRef<HTMLHeadingElement>(null);
  const editorWrapRef       = useRef<HTMLDivElement>(null);
  const editorTextColumnRef = useRef<HTMLDivElement>(null);
  const scrollRef           = useRef<HTMLDivElement>(null);
  const lastSavedContent    = useRef<string | null>(note?.content ?? null);
  const titleFocusedRef     = useRef(false);
  const subPageCreatingRef  = useRef(false);
  const suppressSave        = useRef(false);
const contentLoadingRef   = useRef(false);

const isStaleContent = useNoteStore((s) => s.staleContentIds.has(noteId));

const isEmptyContent = !note?.content ||
  note.content === "null" ||
  note.content === "" ||
  note.content === '{"type":"doc","content":[]}';

  const [bubblePos, setBubblePos]       = useState<BubblePos | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const bubblePosRef                    = useRef<BubblePos | null>(null);
  const slashFromBubble                 = useRef(false);

  const [slashOpen, setSlashOpen]   = useState(false);
  const [slashPos, setSlashPos]     = useState<{ top: number; left: number; caretTop: number }>({ top: 0, left: 0, caretTop: 0 });
  const [slashQuery, setSlashQuery] = useState("");
  const slashStartPos               = useRef<number | null>(null);

  const [linkOpen, setLinkOpen]   = useState(false);
  const [linkPos, setLinkPos]     = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [linkQuery, setLinkQuery] = useState("");
  const linkBracketStart          = useRef<number | null>(null);

  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [findFocus, setFindFocus] = useState<{ tick: number; target: "find" | "replace" }>({ tick: 0, target: "find" });
  const openFindReplaceRef = useRef<(target: "find" | "replace") => void>(() => {});
  openFindReplaceRef.current = (target) => {
    setFindReplaceOpen(true);
    setFindFocus((f) => ({ tick: f.tick + 1, target }));
  };

  const [blockRefOpen,  setBlockRefOpen]  = useState(false);
  const [blockRefPos,   setBlockRefPos]   = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [blockRefQuery, setBlockRefQuery] = useState("");
  const blockRefTriggerStart              = useRef<number | null>(null);

  // Sort pill for the task list around the caret. Coordinates are relative to
  // pillAnchorRef, which sits at the top of the scrolling content, so the pill
  // scrolls with the list instead of staying fixed on screen.
  const [taskListPill, setTaskListPill] = useState<TaskListPill | null>(null);
  const pillAnchorRef = useRef<HTMLDivElement>(null);
  const pillRafRef    = useRef<number | null>(null);
  const pillEditorRef = useRef<TiptapEditor | null>(null);
  const schedulePillUpdate = useCallback((e: TiptapEditor) => {
    pillEditorRef.current = e;
    if (pillRafRef.current !== null) return;
    pillRafRef.current = requestAnimationFrame(() => {
      pillRafRef.current = null;
      const ed = pillEditorRef.current;
      if (!ed || ed.isDestroyed) return;
      const next = computeTaskListPill(ed, pillAnchorRef.current);
      setTaskListPill((prev) => (sameTaskListPill(prev, next) ? prev : next));
    });
  }, []);

  const loadNoteContent = useNoteStore((s) => s.loadNoteContent);

  // Reload content if it becomes empty/stub, or if it's been marked stale by a silent
  // save elsewhere (see staleContentIds in useNoteStore). This ref is an
  // in-flight guard, NOT a permanent one-shot lock — it must reset once
  // the fetch resolves, since this same mounted instance can go stale
  // again later (e.g. a background tab, edited via the graph panel,
  // while it stays mounted the whole time).
  const _contentLoadInFlight = useRef(false);

useEffect(() => {
  if (!isEmptyContent && !isStaleContent) return;
  if (_contentLoadInFlight.current) return;
  _contentLoadInFlight.current = true;
  loadNoteContent(noteId)
    .catch(console.error)
    .finally(() => { _contentLoadInFlight.current = false; });
}, [noteId, isEmptyContent, isStaleContent]);

// Saved positions are kept; any child with no block yet is appended at the bottom.
// Blocks are only dropped for notes that are gone (see subPageSync.ts).
const initialContent = buildInitialContent(
  note?.content,
  noteId,
  notes,
  useNoteStore.getState().dbSettled
);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false }),
      Color,
      TextStyle,
      MultiHighlight,
      CodeBlock, Callout, CheckList, CheckItem, EditorTable, TableRow, TableHeader, TableCell,
      ToggleSummary, ToggleBody, Toggle, ImageExtension, AttachmentExtension,
      TaskItemExitExtension, ToggleKeyboardExtension, CodeBlockSelectAllExtension,
      CodeBlockBackspaceExtension, ListSelectAllExtension, SlashPlaceholderExtension, EmptyLinePlaceholderExtension,
      OrderedListBackspaceExtension, TaskListSortExtension, SubPageNode, SubPageSelectAllExtension, UndoRedoScrollExtension, PDFLinkNode, BlockIdExtension, BlockRefNode, DataviewNode,
      NoteLink.configure({ onNavigate: setActiveNote }), DateChipExtension.configure({
  noteId,
  getTitle: () => useNoteStore.getState().notes.find((n) => n.id === noteId)?.title ?? "Untitled",
}),
      DateChipDeletionWatcher,
      Mathematics.configure({ katexOptions: { throwOnError: false } }),
      MarkdownPasteExtension,
      PasteNoScrollExtension,
      createFindReplaceShortcutExtension((target) => openFindReplaceRef.current(target)),
      Extension.create({ name: "findReplacePlugin",     addProseMirrorPlugins() { return [buildFindReplacePlugin()]; } }),
      Extension.create({ name: "searchHighlightPlugin", addProseMirrorPlugins() { return [buildSearchHighlightPlugin()]; } }),
    ],
    content: initialContent,
    autofocus: false,
    editorProps: {
      attributes: {
        class: "tiptap h-full outline-none",
        "data-placeholder": "Start writing…",
        spellcheck: String(spellCheck),
      },
    },
    onSelectionUpdate: ({ editor: e }) => {
      if (isDraggingRef.current) return;
      if (slashFromBubble.current) return;
      const { from, to, $from } = e.state.selection;

      schedulePillUpdate(e);

      if (from === to) { setHasSelection(false); setBubblePos(null); bubblePosRef.current = null; return; }
      const selectedNodeType = $from.nodeAfter?.type.name ?? "";
      const insideTable = (() => { for (let d = $from.depth; d > 0; d--) { if ($from.node(d).type.name === "table") return true; } return false; })();
      if (selectedNodeType === "image" || selectedNodeType === "attachment" || insideTable) {
        setHasSelection(false); setBubblePos(null); bubblePosRef.current = null; return;
      }
      setHasSelection(true); placeBubble(e);
    },
    onUpdate: ({ editor: e }) => {
      schedulePillUpdate(e);
      const { state } = e;
      const { from }  = state.selection;

      if (slashStartPos.current !== null && !slashFromBubble.current) {
        const slashStart = slashStartPos.current;
        if (from >= slashStart) {
          const textAfterSlash = state.doc.textBetween(slashStart, from, "\n");
          if (textAfterSlash.startsWith("/")) {
            setSlashQuery(textAfterSlash.slice(1));
            if (textAfterSlash.includes(" ")) closeSlashMenuInternal();
            return;
          } else { closeSlashMenuInternal(); return; }
        }
      }

      if (linkBracketStart.current !== null) {
        const bracketStart = linkBracketStart.current;
        if (from >= bracketStart + 2) {
          const textAfter = state.doc.textBetween(bracketStart + 2, from, "\n");
          if (!textAfter.includes("]") && !textAfter.includes("\n")) { setLinkQuery(textAfter); return; }
        }
        closeLinkSuggestInternal();
      }

      const textBefore2ForBlock = from >= 2 ? state.doc.textBetween(from - 2, from, "\n") : "";
      if (blockRefTriggerStart.current !== null) {
        const triggerStart = blockRefTriggerStart.current;
        if (from >= triggerStart + 2) {
          const textAfterTrigger = state.doc.textBetween(triggerStart + 2, from, "\n");
          if (!textAfterTrigger.includes(")") && !textAfterTrigger.includes("\n")) {
            setBlockRefQuery(textAfterTrigger);
            return;
          }
        }
        closeBlockRefSuggestInternal();
      }
      if (textBefore2ForBlock === "((") {
        blockRefTriggerStart.current = from - 2;
        setBlockRefQuery("");
        const coords = e.view.coordsAtPos(from);
        setBlockRefPos({ top: coords.bottom, left: coords.left });
        setBlockRefOpen(true);
      }

      const textBefore2 = from >= 2 ? state.doc.textBetween(from - 2, from, "\n") : "";
      const textBefore1 = from >= 1 ? state.doc.textBetween(from - 1, from, "\n") : "";
      if (textBefore2 === "[[") {
        linkBracketStart.current = from - 2; setLinkQuery("");
        const coords = e.view.coordsAtPos(from);
        setLinkPos({ top: coords.bottom, left: coords.left }); setLinkOpen(true); return;
      }
      if (textBefore1 === "/") {
        slashStartPos.current = from - 1; setSlashQuery("");
        const coords = e.view.coordsAtPos(from);
        setSlashPos({ top: coords.bottom + 6, left: coords.left, caretTop: coords.top - 6 }); setSlashOpen(true);
      }
    },
  });

  // The bubble belongs to the selected line: it moves with it, leaves the screen with it,
  // and drops below the text when there is no room above.
  function placeBubble(e: TiptapEditor) {
    const { from } = e.state.selection;
    const coords = e.view.coordsAtPos(from);
    const view = scrollRef.current?.getBoundingClientRect();
    if (view && (coords.bottom < view.top || coords.top > view.bottom)) { setBubblePos(null); return; }
    const above = coords.top - 48;
    const pos = { top: view && above < view.top + 4 ? coords.bottom + 8 : above, left: coords.left };
    setBubblePos(pos); bubblePosRef.current = pos;
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (!editor || !el || !hasSelection) return;
    const reposition = () => { if (!editor.isDestroyed) placeBubble(editor); };
    // Capture, so sideways scrolling inside a wide table counts too.
    el.addEventListener("scroll", reposition, { passive: true, capture: true });
    window.addEventListener("resize", reposition);
    return () => {
      el.removeEventListener("scroll", reposition, { capture: true });
      window.removeEventListener("resize", reposition);
    };
  }, [editor, hasSelection]);

  function closeSlashMenuInternal() { setSlashOpen(false); setSlashQuery(""); slashStartPos.current = null; slashFromBubble.current = false; }
  function closeLinkSuggestInternal() { setLinkOpen(false); setLinkQuery(""); linkBracketStart.current = null; }
  function closeBlockRefSuggestInternal() { setBlockRefOpen(false); setBlockRefQuery(""); blockRefTriggerStart.current = null; }
  function closeSlashMenu() { closeSlashMenuInternal(); editor?.commands.focus(); }
  function closeLinkSuggest() { closeLinkSuggestInternal(); editor?.commands.focus(); }
  function closeBlockRefSuggest() { closeBlockRefSuggestInternal(); editor?.commands.focus(); }

  useEffect(() => {
    if (!editor || !note?.content) return;
    syncBacklinks(noteId, extractNoteLinkIds(editor)).catch(console.error);
  }, [noteId]);

  useEffect(() => {
  enqueueNoteForIndexing(noteId).catch(console.warn)
}, [noteId])

const setActiveEditor = useUIStore((s) => s.setActiveEditor)

useEffect(() => {
  if (!editor) return
  if (!isActiveTab) return
  setActiveEditor(paneId, editor)
  return () => setActiveEditor(paneId, null)
}, [editor, paneId, isActiveTab])

useEffect(() => {
  if (!editor) return;
  const dom = editor.view.dom as HTMLElement;
  function handleEditorClick() {
    clearSearchHighlight(editor!);
  }
  dom.addEventListener("mousedown", handleEditorClick);
  return () => dom.removeEventListener("mousedown", handleEditorClick);
}, [editor]);

  useEffect(() => {
    if (!editor) return;
    editor.setOptions({
      editorProps: {
        attributes: {
          class: "tiptap h-full outline-none",
          "data-placeholder": "Start writing…",
          spellcheck: String(spellCheck),
        },
      },
    });
    const el = editor.view.dom as HTMLElement;
    el.setAttribute("spellcheck", String(spellCheck));
  }, [editor, spellCheck]);

  // While true, scroll events are not saved: a half-grown note clamps the scroll and would
  // overwrite the real saved position.
  const restoringRef = useRef(initialScrollTop > 0);

  // Open at the remembered position. Runs before the first paint, so there is no jump.
  // If the content is not tall enough yet (images, embeds), the editor stays invisible until
  // the target is reachable, at most 300 ms, and keeps correcting for 3 s unless you scroll.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const target = initialScrollTop;
    if (!el || target <= 0) return;

    let t0 = 0;
    let userMoved = false;
    let revealed = false;
    let started = false;
    let revealTimer: ReturnType<typeof setTimeout> | null = null;
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    const markMoved = () => { userMoved = true; restoringRef.current = false; };
    const events = ["wheel", "touchstart", "mousedown", "keydown"] as const;
    events.forEach((ev) => el.addEventListener(ev, markMoved, { passive: true }));

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      el.style.opacity = "";
      if (started) bootMark(`scroll: hidden ${Math.round(performance.now() - t0)}ms`);
    };
    const apply = () => {
      if (userMoved) { reveal(); return; }
      if (el.clientHeight === 0) return; // tab not on screen yet: wait until it is
      if (!started) {
        started = true;
        t0 = performance.now();
        revealTimer = setTimeout(reveal, 300);
        stopTimer = setTimeout(() => { ro?.disconnect(); restoringRef.current = false; }, 3000);
      }
      el.scrollTop = target;
      if (el.scrollHeight - el.clientHeight >= target - 1) reveal();
    };

    el.style.opacity = "0";
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    Array.from(el.children).forEach((c) => ro?.observe(c));
    apply();

    return () => {
      ro?.disconnect();
      if (revealTimer) clearTimeout(revealTimer);
      if (stopTimer) clearTimeout(stopTimer);
      events.forEach((ev) => el.removeEventListener(ev, markMoved));
      el.style.opacity = "";
      restoringRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!titleRef.current) return;
    const isUntitledNote = /^Untitled-\d+$/.test(note?.title ?? "");
    if (isUntitledNote) {
      const t = setTimeout(() => {
        titleRef.current?.focus();
        const range = document.createRange();
        const sel = window.getSelection();
        if (titleRef.current && sel) {
          range.selectNodeContents(titleRef.current);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }, 50);
      return () => clearTimeout(t);
    }
  }, []);

  // Blank-page flow: the title was already typed, so put the cursor in the body.
  // The blank page stays on top as an overlay until we signal ready (blankHandoff.ts).
  useEffect(() => {
    if (!editor) return;
    if (!consumeBodyFocus()) {
      // Untitled path: the title effect above focuses at 50ms, so release just after it.
      if (!isBlankHandoffActive(paneId)) return;
      const t = setTimeout(() => finishBlankHandoff(paneId), 70);
      return () => clearTimeout(t);
    }
    // Focus synchronously so the caret never goes missing between overlay and editor.
    editor.commands.focus("start");
    if (editor.isFocused) {
      finishBlankHandoff(paneId);
      return;
    }
    // Editor DOM not attached yet: short retry, then release.
    setTimeout(() => {
      if (!editor.isDestroyed) editor.commands.focus("start");
      finishBlankHandoff(paneId);
    }, 50);
  }, [editor]);

  // The pill is placed in content coordinates, so it only needs re-measuring
  // when layout changes: content above the list resizing, or the pane resizing.
  useEffect(() => {
    if (!editor || typeof ResizeObserver === "undefined") return;
    let root: HTMLElement | null = null;
    try { root = editor.view.dom as HTMLElement; } catch { /* view not mounted yet */ }
    const ro = new ResizeObserver(() => schedulePillUpdate(editor));
    if (root) ro.observe(root);
    if (scrollRef.current) ro.observe(scrollRef.current);
    return () => ro.disconnect();
  }, [editor, schedulePillUpdate]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    function handleScroll() {
      if (restoringRef.current) return;
      onScrollChange?.(el!.scrollTop);
      saveScroll(noteId, el!.scrollTop);
    }
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", handleScroll);
      flushScroll(noteId);
    };
  }, [onScrollChange, noteId]);

  // Reload editor content when the store updates it (e.g. after loadNoteContent resolves)
  useEffect(() => {
    if (!editor || !note) return;
    const incoming = note.content ?? null;
    // loadNotes() replaces content with an empty placeholder. Never put that in a mounted
    // editor; the effect above fetches the real content again.
    if (isEmptyContent) return;
    if (incoming === lastSavedContent.current) return;

    // Don't clobber user edits if editor is focused and already has real content
    if (editor.isFocused) {
      const current = JSON.stringify(editor.getJSON());
      const isEmpty = current === '{"type":"doc","content":[{"type":"paragraph"}]}'
        || current === '{"type":"doc","content":[]}';
      if (!isEmpty) {
        lastSavedContent.current = incoming;
        return;
      }
    }

    try {
      const incomingNorm = JSON.stringify(JSON.parse(incoming ?? "null"));
      const savedNorm    = JSON.stringify(JSON.parse(lastSavedContent.current ?? "null"));
      if (incomingNorm === savedNorm) {
        lastSavedContent.current = incoming;
        return;
      }
    } catch { /* malformed JSON — fall through */ }

    lastSavedContent.current = incoming;
    const timer = setTimeout(() => {
      if (editor.isDestroyed) return;
      // Re-check focus — don't overwrite if user started typing
      if (editor.isFocused) {
        const current = JSON.stringify(editor.getJSON());
        const isEmpty = current === '{"type":"doc","content":[{"type":"paragraph"}]}'
          || current === '{"type":"doc","content":[]}';
        if (!isEmpty) return;
      }

      const { from, to } = editor.state.selection;

      contentLoadingRef.current = true;
      // Loading from the store is not a user edit: keep it out of undo history, otherwise Ctrl+Z
      // eventually reverts the whole document swap (and parks the cursor at the end).
      editor.chain().setMeta("addToHistory", false)
        .setContent(incoming ? JSON.parse(incoming) : "").run();
      editor.view.dispatch(editor.state.tr.setMeta("preventAutoSave", true));
      setTimeout(() => { contentLoadingRef.current = false; }, 300);

      try {
        const $from = editor.state.doc.resolve(Math.min(from, editor.state.doc.content.size));
        if ($from.parent.isTextblock) {
          editor.commands.setTextSelection({ from, to });
        }
      } catch { /**/ }

      if (titleRef.current && !titleFocusedRef.current) {
        const isUntitled = /^Untitled-\d+$/.test(note.title);
        titleRef.current.textContent = isUntitled ? "" : note.title;
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [note?.content]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!note?.deleted_at);
  }, [editor, note?.deleted_at]);

  useEffect(() => {
    function handleContentUpdated(e: Event) {
      const { noteId: updatedId, content: freshContent } =
        (e as CustomEvent<{ noteId: string; content: string }>).detail;

      if (updatedId !== noteId || !editor) return;

      let parsed: unknown;
      try { parsed = JSON.parse(freshContent); } catch { return; }

      suppressSave.current = true;
      lastSavedContent.current = freshContent;
      editor.chain().setMeta("addToHistory", false)
        .setContent(parsed as import("@tiptap/core").Content, { emitUpdate: false }).run();

      requestAnimationFrame(() => { suppressSave.current = false; });
    }

    window.addEventListener("idemora:content-updated", handleContentUpdated);
    return () => window.removeEventListener("idemora:content-updated", handleContentUpdated);
  }, [noteId, editor]);

  // Signature of this note's own children only — id/title/source_type — so the
  // reconciler effect below only re-fires when THIS note's children actually
  // change, not on every note mutation anywhere in the app (the old dependency
  // was the whole `notes` array reference, which changes on unrelated edits
  // too). useMemo still recomputes on every `notes` change, but the resulting
  // string is referentially stable when nothing relevant changed, and React's
  // effect-dependency comparison is value equality for primitives.
  const subPageChildrenKey = useMemo(() => {
    return notes
      .filter((n) => n.parent_id === noteId && !n.deleted_at)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((c) => `${c.id}:${c.title}:${c.source_type ?? ""}`)
      .join("|");
  }, [notes, noteId]);

  // Keep the editor's sub-note blocks in step with the store. Runs whether or not the editor is
  // focused: it only inserts/removes individual blocks, so the caret and selection are untouched.
  useEffect(() => {
    if (!editor || !note) return;

    const apply = () => {
      if (editor.isDestroyed || subPageCreatingRef.current) return;
      const { notes: liveNotes, dbSettled: settled } = useNoteStore.getState();
      syncSubPagesIntoEditor(editor, noteId, liveNotes, settled);
    };

    const t = setTimeout(apply, 80);
    return () => clearTimeout(t);
  }, [editor, noteId, subPageChildrenKey, dbSettled]);

  useEffect(() => {
    if (!editor || !note || !pendingScrollHeading || !isActiveTab) return;
    const timer = setTimeout(() => {
      const success = scrollToHeadingText(editor, pendingScrollHeading);
      if (success) setPendingScrollHeading(null);
    }, 100);
    return () => clearTimeout(timer);
  }, [noteId, pendingScrollHeading, isActiveTab]);

  useEffect(() => {
    if (!editor || !note || !pendingScrollQuery || !isActiveTab) return;
    const timer = setTimeout(() => {
      const container = getScrollContainer(editor);
      scrollToQuery(editor, pendingScrollQuery, container, pendingScrollIndex);
      setTimeout(() => {
        if (!editor.isDestroyed) {
          scrollToQuery(editor, pendingScrollQuery, container, pendingScrollIndex);
          setPendingScrollQuery(null);
        }
      }, 400);
    }, 50);
    return () => clearTimeout(timer);
  }, [noteId, pendingScrollQuery, pendingScrollIndex, isActiveTab]);

  useEffect(() => {
    if (!editor || !isActiveTab) return;
    function handleInsertLink(e: Event) {
      const { noteId: linkedId, noteTitle, intoNoteId } = (e as CustomEvent<{ noteId: string; noteTitle: string; intoNoteId?: string }>).detail;
      if (!editor) return;
      if (intoNoteId && intoNoteId !== noteId) return;

      const { doc } = editor.state;

      let alreadyLinked = false;
      doc.descendants((n) => {
        if (n.type.name === "noteLink" && n.attrs.id === linkedId) alreadyLinked = true;
      });
      if (alreadyLinked) return;
      const firstNode = doc.firstChild;

      const isLinksLine =
        firstNode?.type.name === "paragraph" &&
        firstNode.content.size > 0 &&
        (() => {
          let allLinks = true;
          firstNode.forEach((child) => {
            if (child.type.name !== "noteLink" && child.text?.trim() !== "") {
              allLinks = false;
            }
          });
          return allLinks;
        })();

      if (isLinksLine) {
        const insertPos = firstNode!.nodeSize - 1;
        editor!.chain().focus()
          .insertContentAt(insertPos, [
            { type: "text", text: " " },
            { type: "noteLink", attrs: { id: linkedId, label: noteTitle } },
          ])
          .run();
      } else {
        editor!.chain().focus()
          .insertContentAt(0, [{
            type: "paragraph",
            content: [{ type: "noteLink", attrs: { id: linkedId, label: noteTitle } }],
          }])
          .run();
      }
    }
    window.addEventListener("idemora:insert-link", handleInsertLink);
    return () => window.removeEventListener("idemora:insert-link", handleInsertLink);
  }, [editor, isActiveTab]);

  useEffect(() => {
    if (!editor || !isActiveTab) return;
    function handleInsertSubPage(e: Event) {
      const { noteId: subNoteId } = (e as CustomEvent<{ noteId: string }>).detail;
      if (!editor) return;
      const note = useNoteStore.getState().notes.find((n) => n.id === subNoteId);
      editor.chain().focus("end").insertContent([
        { type: "subPage", attrs: { noteId: subNoteId, title: note?.title ?? "Untitled", mode: "display" } },
        { type: "paragraph" },
      ]).run();
    }
    window.addEventListener("idemora:insert-subpage", handleInsertSubPage);
    return () => window.removeEventListener("idemora:insert-subpage", handleInsertSubPage);
  }, [editor, isActiveTab]);

  const onSaveComplete = useCallback((content: string, savedNoteId: string) => {
    lastSavedContent.current = content;
    if (!editor) return;
    syncBacklinks(savedNoteId, extractNoteLinkIds(editor)).catch(console.error);
  }, [editor]);

  useAutoSave({
    editor,
    noteId,
    isActiveTab,
    onSaveComplete,
    suppressSave,
    contentLoading: contentLoadingRef,
  });

  useEffect(() => {
    if (!slashOpen) return;
    function handle(e: KeyboardEvent) { if (e.key === "Escape") { e.preventDefault(); closeSlashMenu(); } }
    document.addEventListener("keydown", handle, true);
    return () => document.removeEventListener("keydown", handle, true);
  }, [slashOpen]);

  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (!isActiveTab) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === "h" || e.key === "f") && !e.shiftKey) {
        const inEditor = (e.target as HTMLElement).closest(".tiptap") !== null;
        if (!inEditor) { e.preventDefault(); openFindReplaceRef.current(e.key.toLowerCase() === "h" ? "replace" : "find"); }
      }
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [isActiveTab]);

  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (!isActiveTab || activePaneId !== paneId) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;

      if (e.key === "g" && !e.shiftKey) {
        e.preventDefault();
        openGraphForNote(noteId);
        return;
      }
      if (e.key === "U" && e.shiftKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("idemora:ai-action", { detail: { action: "summarize" } }));
        return;
      }
      if (e.key === "E" && e.shiftKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("idemora:ai-action", { detail: { action: "explain" } }));
        return;
      }
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [isActiveTab, activePaneId, paneId, noteId, openGraphForNote]);

  useEffect(() => {
    function handle() {
      if (isActiveTab && activePaneId === paneId) openGraphForNote(noteId);
    }
    window.addEventListener("idemora:open-local-graph", handle);
    return () => window.removeEventListener("idemora:open-local-graph", handle);
  }, [isActiveTab, activePaneId, paneId, noteId, openGraphForNote]);

  useEffect(() => {
    if (!editor) return;
    const s = editor.storage as unknown as Record<string, {
      parentNoteId: string;
      paneId: 1 | 2;
      setCreating: (v: boolean) => void;
      isLiveChild: (id: string) => boolean;
    }>;
    if (s["subPage"]) {
      s["subPage"].paneId       = paneId;
      s["subPage"].parentNoteId = noteId;
      s["subPage"].setCreating  = (v) => { subPageCreatingRef.current = v; };
      // Read the store at call time so a delete/move is seen the instant it happens.
      s["subPage"].isLiveChild  = (id) => {
        const n = useNoteStore.getState().notes.find((x) => x.id === id);
        return !!n && !n.deleted_at && n.parent_id === noteId;
      };
    }
  }, [editor, paneId, noteId]);

  useEffect(() => {
    function handleOpenChat(e: Event) {
      const { paneId: targetPane } = (e as CustomEvent).detail;
      if (targetPane === paneId) useUIStore.getState().openChat(paneId);
    }
    window.addEventListener("idemora:open-chat", handleOpenChat);
    return () => window.removeEventListener("idemora:open-chat", handleOpenChat);
  }, [paneId]);

  const getEditorLeft = useCallback(() => {
    if (!editorTextColumnRef.current) return 0;
    return editorTextColumnRef.current.getBoundingClientRect().left + 64;
  }, []);

  const { isDraggingRef } = useDragReorder({
    editor: editor ?? null,
    scrollRef,
    editorWrapRef,
    editorTextColumnRef,
    getEditorLeft,
  });

  // ── Early return — all hooks must be above this line ─────────────────────
if (!note) return null;

  const isUntitled = /^Untitled-\d+$/.test(note.title);

  function handleTitleFocus() { titleFocusedRef.current = true; }
  function handleTitleBlur() {
    titleFocusedRef.current = false;
    if (!note || note.deleted_at) return;
    const title = titleRef.current?.textContent?.trim() ?? "";
    if (!title || title === note.title) return;
    updateNote(note.id, { title });
  }
  function handleTitleKeyDown(e: React.KeyboardEvent<HTMLHeadingElement>) {
    if (e.key === "Enter") { e.preventDefault(); editor?.commands.focus("start"); }
  }
  function handleTitlePaste(e: React.ClipboardEvent<HTMLHeadingElement>) {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text.split(/\r?\n/)[0].trim().slice(0, 80));
  }

  function handleEditorAreaClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!editor) return;
    const tiptapEl = editorWrapRef.current?.querySelector(".tiptap");
    if (!tiptapEl) return;
    const lastChild = tiptapEl.lastElementChild;
    if (!lastChild) { editor.commands.focus("end"); return; }
    if (e.clientY > lastChild.getBoundingClientRect().bottom) {
      const lastNode = editor.state.doc.lastChild;
      const isEmpty  = lastNode?.isTextblock && lastNode.content.size === 0;
      if (!isEmpty) {
        editor.chain().focus("end").insertContentAt(editor.state.doc.content.size, { type: "paragraph" }).focus("end").run();
      } else {
        editor.commands.focus("end");
      }
    }
  }

  function handleSlashCommand(action: () => void) {
    if (!slashFromBubble.current && slashStartPos.current !== null && editor) {
      editor.chain().focus().deleteRange({ from: slashStartPos.current, to: editor.state.selection.from }).run();
    }
    action(); closeSlashMenuInternal();
  }

  function handleSubPageCreate() {
    if (!editor) return;

    const pattern = /^Untitled-(\d+)$/;
    const used    = new Set<number>();
    for (const n of notes) { const m = n.title.match(pattern); if (m) used.add(parseInt(m[1], 10)); }
    let n = 1;
    while (used.has(n)) n++;
    const defaultTitle = `Untitled-${n}`;

    const subPageExt = editor.extensionManager.extensions.find((e) => e.name === "subPage");
    if (subPageExt) {
      const s = editor.storage as unknown as Record<string, { parentNoteId: string; paneId: 1 | 2 }>;
      s["subPage"].parentNoteId = noteId;
      s["subPage"].paneId = paneId;
    }

    markSubPageInserted();
    const insertChain = editor.chain().focus();
    if (slashStartPos.current !== null) {
      insertChain.deleteRange({ from: slashStartPos.current, to: editor.state.selection.from });
    }
    insertChain
      .insertContent([
        { type: "subPage", attrs: { noteId: null, title: defaultTitle, mode: "editing" } },
        { type: "paragraph" },
      ])
      .run();

    closeSlashMenuInternal();
  }

  async function handleImageUpload() {
    if (!editor) return;
    const result = await uploadImageFromDisk();
    if (!result) return;
    editor.chain().focus().insertContent({ type: "image", attrs: { src: result.path, alt: result.name, width: null, align: "left" } }).run();
  }

  async function handleAttachmentUpload(kind: "pdf" | "audio") {
    if (!editor) return;
    const filePath = await pickAttachmentFile();
    if (!filePath) return;
    const bytes      = await readFileBytes(filePath);
    const fileName   = filePath.split(/[\\/]/).pop() ?? "file";
    const ext        = fileName.split(".").pop()?.toLowerCase() ?? "";
    const base       = fileName.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]/gi, "_").slice(0, 40);
    const uniqueName = `${base}_${Date.now()}.${ext}`;
    const savedPath  = await saveAttachment(uniqueName, bytes);
    editor.chain().focus().insertContent({ type: "attachment", attrs: { src: savedPath, filename: fileName, kind, size: bytes.length } }).run();
  }

  function handleThreeDots() {
    const pos = bubblePosRef.current ?? bubblePos;
    if (!pos) return;
    slashFromBubble.current = true; slashStartPos.current = null; setSlashQuery("");
    setSlashPos({ top: pos.top + 52, left: pos.left, caretTop: pos.top });
    setTimeout(() => setSlashOpen(true), 0);
  }

  function convertToToggle() {
    if (!editor) return;
    const { state } = editor;
    const { $from, $to } = state.selection;

    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === "toggle") {
        const togglePos = $from.before(d);
        const textContent = node.textContent;
        editor.chain().focus().command(({ tr, state: s }) => {
          const paragraph = s.schema.nodes.paragraph.create(
            {},
            textContent ? s.schema.text(textContent) : undefined
          );
          tr.replaceWith(togglePos, togglePos + node.nodeSize, paragraph);
          return true;
        }).run();
        return;
      }
    }

    const blocks: { pos: number; node: import("@tiptap/pm/model").Node }[] = [];
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
      if (parent?.type.name === "doc" && node.isBlock) {
        blocks.push({ pos, node });
        return false;
      }
    });

    if (blocks.length === 0) return;

    editor.chain().focus().command(({ tr, state: s }) => {
      for (let i = blocks.length - 1; i >= 0; i--) {
        const { pos, node } = blocks[i];
        const textContent = node.textContent;
        const inlineContent = textContent ? [s.schema.text(textContent)] : [];
        const summary = s.schema.nodes.toggleSummary.create({}, inlineContent);
        const para    = s.schema.nodes.paragraph.create();
        const body    = s.schema.nodes.toggleBody.create({}, para);
        const toggle  = s.schema.nodes.toggle.create({ open: false }, [summary, body]);
        tr.replaceWith(pos, pos + node.nodeSize, toggle);
      }
      return true;
    }).run();
  }

  function convertToTodo() {
    if (!editor) return;
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === "taskItem") {
        editor.chain().focus().liftListItem("taskItem").run();
        return;
      }
    }
    editor.chain().focus().toggleTaskList().run();
  }

  function handleSortTaskList() {
    if (!editor) return;
    editor.chain().focus().sortTaskList().run();
  }

  return (
    <div className="flex h-full w-full overflow-hidden">
      <div className="flex flex-col flex-1 h-full overflow-hidden">

        {/* ── Editor nav bar ── */}
        <div className="flex items-center justify-between gap-2 px-3 h-9 shrink-0">
          <div className="flex items-center gap-1 min-w-0">
            <button
              onClick={() => paneGoBack(paneId)}
              disabled={!canGoBack}
              title="Go back (Ctrl+[)"
              className="shrink-0 w-9 h-9 flex items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
            >
              <svg width="20" height="20" viewBox="0 0 14 14" fill="none">
                <path d="M9 7H3M3 7l3.5-3.5M3 7l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
            <button
              onClick={() => paneGoForward(paneId)}
              disabled={!canGoForward}
              title="Go forward (Ctrl+])"
              className="shrink-0 w-6 h-6 flex items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
            >
              <svg width="20" height="20" viewBox="0 0 14 14" fill="none">
                <path d="M5 7h6M11 7L7.5 3.5M11 7L7.5 10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
            <Breadcrumb noteId={noteId} paneId={paneId} />
          </div>

          {showEditorButtons && (
            <div className="flex items-center gap-1.5 shrink-[20] min-w-0">
              <button
                onClick={() => openGraphForNote(noteId)}
                title="Local Graph"
                className="shrink min-w-[44px] whitespace-nowrap flex items-center gap-1.5 px-2.5 h-7 rounded-full text-xs font-medium transition-colors duration-150 text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)] hover:bg-black/[0.06] dark:hover:bg-white/[0.07] border border-idemora-border"
              >
                <svg className="shrink-0" width="11" height="11" viewBox="0 0 14 14" fill="none">
                  <circle cx="7" cy="7" r="1.5" fill="currentColor"/>
                  <circle cx="2.5" cy="4" r="1.5" fill="currentColor"/>
                  <circle cx="11.5" cy="4" r="1.5" fill="currentColor"/>
                  <circle cx="2.5" cy="10" r="1.5" fill="currentColor"/>
                  <circle cx="11.5" cy="10" r="1.5" fill="currentColor"/>
                  <path d="M7 7L2.5 4M7 7l4.5-3M7 7l-4.5 3M7 7l4.5 3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
                </svg>
                <span className="truncate">Local Graph</span>
              </button>
              <FollowChip noteId={noteId} />
              <ShareButton noteId={noteId} paneId={paneId} />
              {!note.deleted_at && <NoteActionsMenu noteId={noteId} paneId={paneId} />}
            </div>
          )}
        </div>

        {findReplaceOpen && editor && (
          <FindReplace editor={editor} focusSignal={findFocus.tick} focusTarget={findFocus.target} onClose={() => setFindReplaceOpen(false)} />
        )}

        {editor && hasSelection && bubblePos && (
          <div
            style={{ position: "fixed", top: bubblePos.top, left: bubblePos.left, zIndex: 40 }}
            className="flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-idemora-bg-primary border border-idemora-border shadow-xl"
            onMouseDown={(e) => { if ((e.target as HTMLElement).closest("button") === null) e.preventDefault(); }}
          >
            <BubbleBtn onClick={() => editor.chain().focus().toggleBold().run()}   active={editor.isActive("bold")}   title="Bold"><span className="font-bold text-sm">B</span></BubbleBtn>
            <BubbleBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive("italic")} title="Italic"><span className="italic text-sm">I</span></BubbleBtn>
            <BubbleBtn onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive("strike")} title="Strikethrough"><span className="line-through text-sm">S</span></BubbleBtn>
            <BubbleBtn onClick={() => editor.chain().focus().toggleCode().run()}   active={editor.isActive("code")}   title="Inline code"><span className="font-mono text-sm">{"<>"}</span></BubbleBtn>
            <div className="w-px h-4 bg-idemora-border mx-0.5" />
            <BubbleBtn onClick={convertToToggle} active={editor.isActive("toggle")} title="Convert to toggle">
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                <path d="M3 4l3 3-3 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                <path d="M8 9.5h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
              </svg>
            </BubbleBtn>
            <BubbleBtn onClick={convertToTodo} active={editor.isActive("taskItem")} title="Convert to to-do">
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                <rect x="1.5" y="1.5" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.4"/>
                <path d="M3.5 6.5l2 2 3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </BubbleBtn>
            <div className="w-px h-4 bg-idemora-border mx-0.5" />
            <button onClick={handleThreeDots} title="More commands" className="w-8 h-7 flex items-center justify-center rounded-md text-idemora-text-normal hover:text-idemora-text-muted hover:bg-idemora-bg-secondary transition-colors duration-75">
              <span className="text-sm tracking-widest">···</span>
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto" ref={scrollRef}>
          {/* Zero-height origin for the Sort pill: absolutely positioned children scroll with the content. */}
          <div ref={pillAnchorRef} style={{ position: "relative", height: 0 }}>
            {editor && taskListPill && isActiveTab && (
              <div
                style={{
                  position: "absolute", zIndex: 40, top: taskListPill.top,
                  ...(taskListPill.left !== null ? { left: taskListPill.left } : { right: taskListPill.right ?? 0 }),
                }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button
                  onClick={handleSortTaskList}
                  title={SORT_PILL_TITLES[taskListPill.sortState]}
                  className="flex items-center gap-1.5 px-2.5 h-6 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-150 border bg-idemora-bg-primary text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary border-idemora-border shadow-sm"
                >
                  <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
                    <path d="M1.5 3h5M1.5 5.5h3.5M1.5 8h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                    <path d="M8.5 2v7M8.5 9l-1.5-1.5M8.5 9l1.5-1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                  {SORT_PILL_LABELS[taskListPill.sortState]}
                </button>
              </div>
            )}
          </div>
          <div ref={editorTextColumnRef} className="w-full mx-auto pl-16 pr-8 py-6 min-h-full max-w-4xl xl:max-w-240 2xl:max-w-5xl cursor-text" onClick={handleEditorAreaClick}>
            <FrontmatterEditor
              frontmatter={note.frontmatter ?? null}
              onChange={(frontmatter) => {
  updateNote(note.id, { frontmatter });
  // Phase 13: sync frontmatter to goals — fire and forget
  import("@/features/goals/lib/frontmatterGoalParser").then(({ parseAndSyncFrontmatter }) => {
    parseAndSyncFrontmatter(note.id, note.title, frontmatter).catch(console.error);
  });
}}
            />
            <h1
              ref={titleRef}
              contentEditable suppressContentEditableWarning spellCheck={false}
              autoCorrect="off" autoCapitalize="off"
              onFocus={handleTitleFocus} onBlur={handleTitleBlur}
              onKeyDown={handleTitleKeyDown} onPaste={handleTitlePaste}
              className="block w-full font-bold outline-none text-idemora-text-normal empty:before:content-[attr(data-placeholder)] empty:before:text-idemora-text-faint empty:before:pointer-events-none"
              style={{ fontSize: "3rem", lineHeight: 1.2 }}
              data-placeholder={isUntitled ? note.title : "Untitled"}
            >
              {isUntitled ? "" : note.title}
            </h1>

            <LastEdited timestamp={note.updated_at} />

            <TagBar noteId={note.id} tags={note.tags} />
            <div key={note.id} ref={editorWrapRef}>
              <EditorContent editor={editor} className="text-idemora-text-normal min-h-[60vh]" />
              <div className="h-[25vh]" />
            </div>
          </div>
          <SubPagesSection noteId={note.id} paneId={paneId} editor={editor ?? null} />
        </div>

        <StatusBar editor={editor ?? null} paneId={paneId} />
        {myVersionHistoryOpen && isActiveTab && <VersionHistory noteId={note.id} paneId={paneId} />}
      </div>

      {/* OutlinePanel is rendered once, centrally, in App.tsx's renderPane — not here, to avoid double-mounting */}
      {mySimilarOpen && isActiveTab && <SimilarNotesPanel noteId={note.id} paneId={paneId} />}
      {editor && <TableControls editor={editor} />}

      {slashOpen && editor && (
        <SlashMenu
          position={slashPos}
          editor={editor}
          query={slashQuery}
          noteId={noteId}
          paneId={paneId}
          onCommand={handleSlashCommand}
          onClose={closeSlashMenu}
          onImageUpload={handleImageUpload}
          onAttachmentUpload={handleAttachmentUpload}
          onSubPageCreate={handleSubPageCreate}
        />
      )}
      {linkOpen && editor && linkBracketStart.current !== null && (
        <NoteLinkSuggest position={linkPos} editor={editor} query={linkQuery} bracketStart={linkBracketStart.current} onClose={closeLinkSuggest} />
      )}
      {blockRefOpen && editor && blockRefTriggerStart.current !== null && (
        <BlockRefSuggest
          position={blockRefPos}
          editor={editor}
          query={blockRefQuery}
          triggerStart={blockRefTriggerStart.current}
          onClose={closeBlockRefSuggest}
        />
      )}
    </div>
  );
}

// Sort pill

type TaskListPill = { top: number; left: number | null; right: number | null; sortState: TaskListSortState };

const PILL_HEIGHT   = 24;
const PILL_GAP      = 4;
// Free space needed above the list to keep the pill above its left corner.
const PILL_MIN_ROOM = PILL_HEIGHT + PILL_GAP + 2;

// The label shows the list's current sort state; the tooltip says what a click does.
const SORT_PILL_LABELS: Record<TaskListSortState, string> = {
  original:       "Sort",
  uncheckedFirst: "Unchecked first",
  checkedFirst:   "Checked first",
};
const SORT_PILL_TITLES: Record<TaskListSortState, string> = {
  original:       "Sort: unchecked first",
  uncheckedFirst: "Sorted: unchecked first. Click for checked first",
  checkedFirst:   "Sorted: checked first. Click to restore the original order",
};

function sameTaskListPill(a: TaskListPill | null, b: TaskListPill | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.right === b.right && a.sortState === b.sortState;
}

/**
 * Finds the innermost task list around the caret and returns where its Sort pill
 * goes, in pixels relative to `anchor`. The pill sits just above the list's left
 * corner; when the block above leaves no room for it (a heading directly over the
 * list, say) it moves to the list's right corner instead of covering that text.
 */
function computeTaskListPill(editor: TiptapEditor, anchor: HTMLElement | null): TaskListPill | null {
  if (!anchor || editor.isDestroyed) return null;
  const { $from } = editor.state.selection;

  // A list inside a collapsed toggle is clipped, not removed: it keeps its own
  // box and the caret stays in it. So the document decides, not the layout.
  for (let d = $from.depth; d > 0; d--) {
    const ancestor = $from.node(d);
    if (ancestor.type.name === "toggle" && !ancestor.attrs.open) return null;
  }

  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name !== "taskList") continue;

    let dom: HTMLElement | null = null;
    try { dom = editor.view.nodeDOM($from.before(depth)) as HTMLElement | null; } catch { return null; }
    if (!dom || !dom.isConnected) return null;

    const list = dom.getBoundingClientRect();
    if (list.width === 0 && list.height === 0) return null; // not laid out
    const origin = anchor.getBoundingClientRect();

    const prev = dom.previousElementSibling as HTMLElement | null;
    const parent = dom.parentElement;
    const ceiling = prev
      ? prev.getBoundingClientRect().bottom
      : parent && parent !== editor.view.dom ? parent.getBoundingClientRect().top : null;
    const roomy = ceiling === null || list.top - ceiling >= PILL_MIN_ROOM;

    return {
      top:       Math.round(list.top - origin.top - PILL_HEIGHT - PILL_GAP),
      left:      roomy ? Math.round(list.left - origin.left) : null,
      right:     roomy ? null : Math.round(origin.right - list.right),
      sortState: readTaskListSortState(node.attrs["data-sort-state"]),
    };
  }
  return null;
}

function BubbleBtn({ onClick, active, title, children }: {
  onClick: () => void; active: boolean; title: string; children: React.ReactNode;
}) {
  return (
    <button
      onMouseDown={(e) => { e.preventDefault(); onClick(); }}
      title={title}
      className={`w-8 h-7 flex items-center justify-center rounded-md transition-colors duration-75 ${
        active ? "bg-idemora-bg-secondary text-idemora-text-normal" : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
      }`}
    >
      {children}
    </button>
  );
}