// src/App.tsx
import { useEffect, useCallback, useState, useRef } from "react";
import { initDb, startMaintenance } from "@/features/notes/db/queries";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { SidebarPanelButtons } from "@/features/ui/components/SidebarPanelButtons";
import { useAppSettings } from "@/features/ui/store/useAppSettings";
import { Sidebar } from "@/features/notes/components/Sidebar";
import { Editor } from "@/features/editor/components/Editor";
import { NotepadEditor } from "@/features/editor/components/Notepad/NotepadEditor";
import { EmptyState } from "@/features/ui/components/EmptyState";
import { CommandPalette } from "@/features/ui/components/CommandPalette";
import { GlobalTooltip } from "@/features/ui/components/GlobalTooltip";
import { KeyboardShortcuts } from "@/features/ui/components/KeyboardShortcuts";
import { ImportModal } from "@/features/ui/components/ImportModal";
 
import { SettingsModal } from "@/features/ui/components/SettingsModal";
import { VaultSyncGate } from "@/features/sync/components/VaultSyncGate";
import { FollowHost } from "@/features/sharing/components/follow/FollowHost";
import { TabBar } from "@/features/ui/components/TabBar";
import { SplitDivider } from "@/features/ui/components/SplitDivider";
import { TipsPanel } from "@/features/ui/components/TipsPanel";
import { FileTreePanel } from "@/features/notes/components/FileTree/FileTreePanel";
import { GraphView, type GraphViewHandle } from "@/features/graph/GraphView";
import { CalendarView, type CalendarViewHandle } from "@/features/calendar/components/CalendarView"; 
import { SharedWithMeView } from "@/features/sharing/components/SharedWithMeView";
import { shareActiveNote } from "@/features/sharing/lib/shareActiveNote";
import { prosemirrorToMarkdown } from "@/lib/exporters/markdown";
import { exportToPdf } from "@/lib/exporters/pdf";
import { exportToDocx } from "@/lib/exporters/docx";
import { exportNotesToFile, exportDocxToFile } from "@/lib/tauri/fs";
import { ForgottenNoteBar } from "@/features/ui/components/ForgottenNoteBar";
import { DeadlineResurfaceBar } from "@/features/ui/components/DeadlineResurfaceBar";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ConflictBadge } from "@/features/sync/components/ConflictBadge";
 
import "@/styles/main.css";
import "@/styles/idemora-theme.css";
import { invoke } from "@tauri-apps/api/core";
import { OnboardingModal, useSampleNotes } from "./features/onboarding";
import { UpdateToast } from "@/features/ui/components/UpdateToast";
import { useAIStore } from "./features/ai/store/useAIStore";
import { runScheduledBackupIfDue } from "@/features/backup/lib/scheduler";
import { NewTabScreen } from "@/features/ui/components/NewTabScreen";
import { TagsPanel } from "@/features/notes/components/Sidebar/TagsPanel";
import { BacklinksPanel } from "@/features/editor/components/Editor/BacklinksPanel";
import { OutlinePanel } from "@/features/editor/components/Editor/OutlinePanel";
import { toggleSubPageTree } from "@/features/editor/components/Editor/outlineMode";
import { ChatPanel } from "@/features/ai/components/ChatPanel";
import { useChatSessionStore } from "@/features/ai/store/useChatSessionStore";
import { CanvasWorkspace } from "@/features/canvas/components/CanvasWorkspace";
import { PDFViewerPanel } from "@/features/viewer/components/PDFViewerPanel";
import { MoveBlockModal } from "@/features/ui/components/MoveBlockModal";
// PATCH: 1. Add import near the top with other modal imports
import { AISetupModal } from "@/features/ai/components/AISetupModal";
import { setDev429Simulation } from "@/features/ai/lib/client"
import { startUndoExpiryInterval } from "@/features/ai/lib/tools/confirmationGate"
import { applyMidnightTransitions } from "@/features/calendar/lib/colourState";
import { useScoreStore } from "@/features/score/store/useScoreStore";
import {
  snapshotTodayEvents,
  backfillPastEvents,
  ensureYesterdayLocked,
  lockDayAndWriteScore,
  getMillisecondsUntilMidnight,
  getPreviousDay,
  getLocalDateISO,
  refreshStreak,
} from "@/features/score/lib/scoreComputer";
import { getAllMilestones } from "@/features/goals/db/goalQueries";
import { syncMilestonesToCalendar } from "@/features/calendar/lib/layerSync";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
 
import { startPushQueueDrain } from "@/features/sync/lib/drainPushQueue";
import { getDb } from "@/features/notes/db/client";
import { timed, bootMark, installBootProf } from "@/lib/bootProfiler";
import { whenUserIdle } from "@/lib/idleGate";
import { pruneReconcileData } from "@/features/sync/lib/reconcileStore";


document.addEventListener("keydown", (e) => {
  if (e.key === "F5") e.preventDefault();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") e.preventDefault();
});

// Left zone is always 272px when open, 40px when closed.
const LEFT_ZONE_OPEN   = 272;
const LEFT_ZONE_CLOSED = 40;

function TabContent({
  tab, isActive, notes, paneId, scrollPositions,
}: {
  tab: { id: string; noteId: string | null };
  isActive: boolean;
  notes: import("@/types").Note[];
  paneId: 1 | 2;
  scrollPositions: React.MutableRefObject<Map<string, number>>;
}) {
  const noteId = tab.noteId;
  const note = noteId ? notes.find((n) => n.id === noteId) : null;
  const isPdfOrCanvas = note?.is_canvas || note?.source_type === "pdf";

  // PDF and canvas: unmount when inactive to kill rAF loops and pdfjs workers
  if (!isActive && isPdfOrCanvas) return null;

  return (
    <div
      className="flex-1 flex overflow-hidden"
      style={{ display: isActive ? "flex" : "none" }}
    >
      {noteId === null ? (
        <NewTabScreen paneId={paneId} />
      ) : note?.is_canvas ? (
        <CanvasWorkspace key={noteId} noteId={noteId} paneId={paneId} />
      ) : note?.source_type === "pdf" ? (
        <PDFViewerPanel key={noteId} noteId={noteId} paneId={paneId} />
      ) : note?.source_type === "notepad" ? (
        <NotepadEditor key={noteId} noteId={noteId} paneId={paneId} isActive={isActive} />
      ) : (
        <Editor
          key={noteId}
          noteId={noteId}
          paneId={paneId}
          initialScrollTop={scrollPositions.current.get(noteId) ?? 0}
          onScrollChange={(top) => scrollPositions.current.set(noteId, top)}
        />
      )}
    </div>
  );
}

export default function App() {
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [dbReady, setDbReady]     = useState(false);
  const [dbError, setDbError]     = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [moveBlockOpen, setMoveBlockOpen] = useState(false);
  // PATCH: 2. Add state variable near the other useState declarations
  const [showAISetup, setShowAISetup] = useState(false);

  const moveBlockDetailRef = useRef<{
    nodeJson:         unknown;
    deleteFromSource: () => void;
  } | null>(null);

  // Note store
  const loadNotes              = useNoteStore((s) => s.loadNotes);
  const activeNoteId           = useNoteStore((s) => s.activeNoteId);
  const notes                  = useNoteStore((s) => s.notes);
    
  const setActive              = useNoteStore((s) => s.setActiveNote);
  const setDbSettled           = useNoteStore((s) => s.setDbSettled);

  // UI store
  const panelOpen           = useUIStore((s) => s.activeSidebarPanel !== null);
  const toggleSidebarPanel  = useUIStore((s) => s.toggleSidebarPanel);
  const togglePalette       = useUIStore((s) => s.togglePalette);
  const openShortcuts       = useUIStore((s) => s.openShortcuts);
  const openSettings        = useUIStore((s) => s.openSettings);
  const openTabInPane2      = useUIStore((s) => s.openTabInPane2);
  const pane1FileTreeOpen   = useUIStore((s) => s.pane1FileTreeOpen);
  const pane2FileTreeOpen   = useUIStore((s) => s.pane2FileTreeOpen);
  const toggleFileTree      = useUIStore((s) => s.toggleFileTree);
  const openBacklinks       = useUIStore((s) => s.openBacklinks);
  const closeBacklinks      = useUIStore((s) => s.closeBacklinks);
  const openOutline         = useUIStore((s) => s.openOutline);
  const closeOutline        = useUIStore((s) => s.closeOutline);
    
const graphOpen           = useUIStore((s) => s.graphOpen);
const openGraph           = useUIStore((s) => s.openGraph);
const graphFocusNoteId    = useUIStore((s) => s.graphFocusNoteId);
const calendarOpen        = useUIStore((s) => s.calendarOpen);
const sharedOpen          = useUIStore((s) => s.sharedOpen);
const openCalendar        = useUIStore((s) => s.openCalendar);
  const activePaneId        = useUIStore((s) => s.activePaneId);
  const tabs                = useUIStore((s) => s.tabs);
  const activeTabId         = useUIStore((s) => s.activeTabId);
  const openTab             = useUIStore((s) => s.openTab);
    
  const closeActiveTab      = useUIStore((s) => s.closeActiveTab);
  const cycleTab            = useUIStore((s) => s.cycleTab);
  const pane2Tabs           = useUIStore((s) => s.pane2Tabs);
  const pane2ActiveTabId    = useUIStore((s) => s.pane2ActiveTabId);
  const splitOpen           = useUIStore((s) => s.splitOpen);
  const setActivePaneId     = useUIStore((s) => s.setActivePaneId);
  const pane1BacklinksOpen  = useUIStore((s) => s.pane1BacklinksOpen);
  const pane2BacklinksOpen  = useUIStore((s) => s.pane2BacklinksOpen);
  const pane1OutlineOpen    = useUIStore((s) => s.pane1OutlineOpen);
  const pane2OutlineOpen    = useUIStore((s) => s.pane2OutlineOpen);
  const chatOpen1           = useUIStore((s) => s.chatOpen1);
  const chatOpen2           = useUIStore((s) => s.chatOpen2);
  const activeEditors = useUIStore((s) => s.activeEditors);
  const openEmptyTab = useUIStore((s) => s.openEmptyTab);
  const reopenClosedTab = useUIStore((s) => s.reopenClosedTab);


  
  // Right panel state from store (single source of truth)
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const toggleRightPanel = useUIStore((s) => s.toggleRightPanel);
  

  // Add these with the other UI store hooks
const openTags = useUIStore((s) => s.openTags);
const closeTags = useUIStore((s) => s.closeTags);
const pane1TagsOpen = useUIStore((s) => s.pane1TagsOpen);
const pane2TagsOpen = useUIStore((s) => s.pane2TagsOpen);

  // App settings
  const settings       = useAppSettings((s) => s.settings);
  const updateSetting  = useAppSettings((s) => s.updateSetting);
  const settingsLoaded = useAppSettings((s) => s.loaded);

  // Refs
  const graphViewRef     = useRef<GraphViewHandle>(null);
const calendarViewRef  = useRef<CalendarViewHandle>(null);
  const slideTimeout     = useRef<ReturnType<typeof setTimeout> | null>(null);
    
  const scrollPositions  = useRef<Map<string, number>>(new Map());

  // Right panel active states
const tagsActive = activePaneId === 1 ? pane1TagsOpen : pane2TagsOpen;
  const backlinkActive = activePaneId === 1 ? pane1BacklinksOpen : pane2BacklinksOpen;
  const outlineActive  = activePaneId === 1 ? pane1OutlineOpen   : pane2OutlineOpen;
  const chatActive     = activePaneId === 1 ? chatOpen1          : chatOpen2;

  const leftZoneWidth = panelOpen ? LEFT_ZONE_OPEN : LEFT_ZONE_CLOSED;

  useEffect(() => {
    function preventZoom(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && (e.key === "+" || e.key === "-" || e.key === "=" || e.key === "0")) {
        e.preventDefault();
      }
    }
    function preventWheelZoom(e: WheelEvent) {
      if (e.ctrlKey) e.preventDefault();
    }
    window.addEventListener("keydown", preventZoom);
    window.addEventListener("wheel", preventWheelZoom, { passive: false });
    return () => {
      window.removeEventListener("keydown", preventZoom);
      window.removeEventListener("wheel", preventWheelZoom);
    };
  }, []);

  useEffect(() => {
    const w = getCurrentWindow();
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const sync = () => {
      w.isMaximized().then((m) => { if (!cancelled) setIsWindowMaximized(m); }).catch(() => {});
    };
    sync();
    w.onResized(sync).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    });
    return () => { cancelled = true; unlisten?.(); };
  }, []);

  useEffect(() => {
  let cancelled = false;
  console.log("[boot] effect start", performance.now());
  installBootProf(getDb); // dev-only: exposes window.__bootProf
  bootMark("boot effect start");

  // Fire-and-forget, deliberately outside the local-first boot chain below —
  // sync session restoration must never block or gate dbReady/notesLoaded.
  void timed("restoreSession (sync, fire-and-forget)", () => useSyncStore.getState().restoreSession());

  initDb()
    .then(async () => {
      console.log("[boot] initDb resolved", performance.now());
      if (cancelled) return;
      setDbReady(true);
      startPushQueueDrain(); // 4c: retry queued hosted pushes (needs the queue table from initDb)
      // 4d.3: drop reconcile backups and saved choices past the retention window.
      // Fire-and-forget so it can never block boot.
      getDb()
        .then((db) => timed("pruneReconcileData", () => pruneReconcileData(db)))
        .catch((err) => console.warn("[sync] reconcile prune failed:", err));
      return Promise.all([
        timed("settings: ui loadSettings", () => useUIStore.getState().loadSettings()),
        timed("settings: appSettings load", () => useAppSettings.getState().load()),
        timed("settings: loadAISettings", () => useAIStore.getState().loadAISettings()),
      ]);
    })
    .then(() => {
      console.log("[boot] settings loaded", performance.now());
      if (!cancelled) return loadNotes();
    })
    .then(async () => {
      console.log("[boot] loadNotes resolved (loading screen should disappear now)", performance.now());
      if (cancelled) return;
      setNotesLoaded(true);
      setTimeout(() => { if (!cancelled) setDbSettled(); }, 6000);

      // ── Calendar / Score startup sequence (Phase 4) ──────────────────────
      // Order matters: midnight transitions must apply before backfill/snapshot
      // read colour_state, and backfill must run before snapshot so today's
      // events aren't double-counted as "past".
      // These jobs share the database with whatever the user does first, so they start
      // after a short pause and step aside while the user is typing or clicking.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await whenUserIdle();
        await timed("calendar: applyMidnightTransitions", () => applyMidnightTransitions());
        await whenUserIdle();
        await timed("calendar: backfillPastEvents", () => backfillPastEvents());
        await whenUserIdle();
        await timed("calendar: ensureYesterdayLocked", () => ensureYesterdayLocked());
        await whenUserIdle();
        const todayEvents = await timed("calendar: snapshotTodayEvents", () => snapshotTodayEvents());
        if (!cancelled) useScoreStore.getState().setTodayEvents(todayEvents);

        // Compute streak from historical daily_scores
        await whenUserIdle();
        await timed("calendar: refreshStreak", () => refreshStreak());

        // ── Milestone sync (one-time at startup) ────────────────────────────
        getAllMilestones()
          .then(syncMilestonesToCalendar)
          .catch(console.error);

        await whenUserIdle();
        await timed("backup: runScheduledBackupIfDue", () => runScheduledBackupIfDue());
      } finally {
        // Database upkeep goes last, so it never overlaps the jobs above.
        void startMaintenance();
      }
    })
    .catch((err) => { if (!cancelled) setDbError(String(err)); });

  return () => { cancelled = true; };
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

  useSampleNotes();

useEffect(() => {
  const unsub = useNoteStore.subscribe((state, prev) => {
    if (prev.notes.length > 0 && state.notes.length === 0) {
      console.error("[WIPE] notes array went to 0", new Error().stack);
    } else if (prev.notes.length > 0 && state.notes.length < prev.notes.length) {
      console.warn(`[SHRINK] notes dropped from ${prev.notes.length} to ${state.notes.length}`, new Error().stack);
    }
  });
  return unsub;
}, []);

useEffect(() => {
  if (!dbReady) console.error("[dbReady flipped false]", new Error().stack);
}, [dbReady]);

useEffect(() => {
  if (!notesLoaded) console.error("[notesLoaded flipped false]", new Error().stack);
}, [notesLoaded]);

  useEffect(() => {
    if (settingsLoaded && !settings.hasCompletedOnboarding) setShowOnboarding(true);
  }, [settingsLoaded, settings.hasCompletedOnboarding]);

useEffect(() => {
  // PATCH: Add dev testing hook
  (window as any).__aiTest = { setDev429Simulation }
  startUndoExpiryInterval()
}, [])

  // PATCH: 3. Add effect near the onboarding effect (after it, so it fires after)
  useEffect(() => {
  if (
    settingsLoaded &&
    settings.hasCompletedOnboarding &&
    !settings.hasSeenAISetup
  ) {
    setShowAISetup(true);
  }
}, [settingsLoaded, settings.hasCompletedOnboarding, settings.hasSeenAISetup]);

  const handleOnboardingComplete = useCallback(() => {
    setShowOnboarding(false);
    updateSetting("hasCompletedOnboarding", true);
  }, [updateSetting]);

  const [updateVersion, setUpdateVersion] = useState<string | null>(null);

useEffect(() => {
    if (!dbReady) return;
    async function checkForUpdates() {
      try {
        const version = await timed("updater: check_for_updates", () => invoke<string | null>("check_for_updates"));
        if (version) setUpdateVersion(version);
      } catch (err) {
        console.error("Updater error:", err);
      }
    }
    checkForUpdates();
  }, [dbReady]);

  // ── Midnight lock scheduler (Phase 4) ──────────────────────────────────────
  //
  // This timer is the "happy path" — if the device sleeps overnight, this
  // won't fire on schedule. ensureYesterdayLocked() in the startup sequence
  // above is the real safety net for that case.
  useEffect(() => {
    if (!dbReady) return;

    let dailyInterval: ReturnType<typeof setInterval> | null = null;

    function runLockAndResnapshot() {
      const dayToLock = getPreviousDay(getLocalDateISO());
      lockDayAndWriteScore(dayToLock)
        .then(() => snapshotTodayEvents())
        .then((events) => useScoreStore.getState().setTodayEvents(events))
        .catch(console.error);
    }

    const midnightTimeout = setTimeout(() => {
      runLockAndResnapshot();
      dailyInterval = setInterval(runLockAndResnapshot, 24 * 60 * 60 * 1000);
    }, getMillisecondsUntilMidnight());

    return () => {
      clearTimeout(midnightTimeout);
      if (dailyInterval) clearInterval(dailyInterval);
    };
  }, [dbReady]);


  

    useEffect(() => {
    function handle() {
      createNewNoteInNewTab();
    }
    window.addEventListener("idemora:new-note-new-tab", handle);
    return () => window.removeEventListener("idemora:new-note-new-tab", handle);
  }, []);

  useEffect(() => {
    function handle() {
      if (!useUIStore.getState().calendarOpen) {
        useUIStore.getState().openCalendar();
      }
    }
    window.addEventListener("idemora:open-calendar", handle);
    return () => window.removeEventListener("idemora:open-calendar", handle);
  }, []);

  useEffect(() => {
    function handle(e: Event) {
      const detail = (e as CustomEvent).detail as {
        nodeJson:         unknown;
        deleteFromSource: () => void;
      };
      moveBlockDetailRef.current = detail;
      setMoveBlockOpen(true);
    }
    window.addEventListener("idemora:move-block", handle);
    return () => window.removeEventListener("idemora:move-block", handle);
  }, []);

  useEffect(() => {
    const noteId = useUIStore.getState().activeTabNoteId();
    if (noteId && noteId !== useNoteStore.getState().activeNoteId) setActive(noteId, true);
    if (noteId) useChatSessionStore.getState().setPaneNote(1, noteId);
  }, [activeTabId]);

  useEffect(() => {
    const noteId = useUIStore.getState().paneActiveNoteId(2);
 
    if (noteId) useChatSessionStore.getState().setPaneNote(2, noteId);
  }, [pane2ActiveTabId]);

  // Nothing open in the active pane (e.g. all tabs closed): clear the note selection.
  // Otherwise the last closed note still reads as active, and clicking it in the
  // sidebar only toggles its children instead of reopening it.
  useEffect(() => {
    const ui = useUIStore.getState();
    const openNoteId = ui.paneActiveNoteId(ui.activePaneId);
    if (!openNoteId && useNoteStore.getState().activeNoteId) {
      useNoteStore.getState().setActiveNote(null, true);
    }
  }, [activeTabId, pane2ActiveTabId, activePaneId]);

  function triggerNav(action: () => void) {
    if (slideTimeout.current) clearTimeout(slideTimeout.current);
    action();
    slideTimeout.current = setTimeout(() => {}, 300);
  }

  async function handleMoveBlockConfirm(destNoteId: string) {
    const detail = moveBlockDetailRef.current;
    if (!detail) return;

    const { nodeJson, deleteFromSource } = detail;
    const destNote = notes.find((n) => n.id === destNoteId);
    if (!destNote) return;

    // Parse destination content and append the block node JSON
    let content: { type: string; content?: unknown[] };
    try {
      content = destNote.content ? JSON.parse(destNote.content) : { type: "doc", content: [] };
    } catch {
      content = { type: "doc", content: [] };
    }

    if (!Array.isArray(content.content)) content.content = [];
    content.content.push(nodeJson);

    // Persist the updated destination note
    await useNoteStore.getState().updateNote(destNoteId, {
      content: JSON.stringify(content),
    });

    // Remove block from source editor
    deleteFromSource();

    moveBlockDetailRef.current = null;
  }

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (!dbReady) return;
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && e.key === "Tab") { e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return; }
    // Ctrl+1 ... Ctrl+9 jump to the 1st ... 9th tab. e.code keeps it layout-independent (AZERTY etc.)
    if (ctrl && !e.shiftKey && !e.altKey) {
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (digit) { e.preventDefault(); useUIStore.getState().goToTab(Number(digit[1]) - 1); return; }
    }
    if (ctrl && e.key === "k")   { e.preventDefault(); togglePalette(); }
    if (ctrl && e.key === "t") {
      e.preventDefault();
      const ui = useUIStore.getState();
      if (ui.splitOpen && ui.activePaneId === 2) ui.openEmptyTabInPane2();
      else openEmptyTab();
    }
    if (ctrl && e.altKey && !e.shiftKey && e.code === "KeyN") {
      e.preventDefault();
      const ui = useUIStore.getState();
      // Same tab handling as new note in new tab, but top-level: notepads never get a parent.
      const pane = ui.splitOpen && ui.activePaneId === 2 ? 2 : 1;
      const tab = pane === 2 ? ui.openEmptyTabInPane2() : ui.openEmptyTab();
      useNoteStore.getState().createNote({ title: "Notepad", source_type: "notepad", rag_excluded: 1 }, { tabId: tab.id, pane });
      return;
    }
    if (ctrl && !e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      createNewNoteInNewTab(e.shiftKey);
      return;
    }
    if (ctrl && e.key === "\\") { e.preventDefault(); toggleSidebarPanel("notes"); }
    if (ctrl && e.key === ";")  {
  e.preventDefault();
  const ui = useUIStore.getState();
  const pane = ui.activePaneId;
  const isOpen = pane === 2 ? ui.pane2BacklinksOpen : ui.pane1BacklinksOpen;
  isOpen ? ui.closeBacklinks(pane) : ui.openBacklinks(pane);
}
    if (ctrl && e.key === "'")  {
  e.preventDefault();
  const ui = useUIStore.getState();
  const pane = ui.activePaneId;
  const isOpen = pane === 2 ? ui.pane2OutlineOpen : ui.pane1OutlineOpen;
  isOpen ? ui.closeOutline(pane) : ui.openOutline(pane);
}
    // Ctrl+Shift+O: the Outline panel on its Sub-pages view (closes it if already there).
    if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      toggleSubPageTree(useUIStore.getState().activePaneId);
      return;
    }
    if (ctrl && e.shiftKey && e.key === "?") { e.preventDefault(); openShortcuts(); }
    if (ctrl && e.key === "w")  { e.preventDefault(); closeActiveTab(); }
if (ctrl && e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); useUIStore.getState().reopenClosedTab(); return; }
    if (ctrl && e.key === "[") {
      e.preventDefault();
      const ui = useUIStore.getState();
      if (ui.paneCanGoBack(ui.activePaneId)) triggerNav(() => ui.paneGoBack(ui.activePaneId));
    }
    if (ctrl && e.key === "]") {
      e.preventDefault();
      const ui = useUIStore.getState();
      if (ui.paneCanGoForward(ui.activePaneId)) triggerNav(() => ui.paneGoForward(ui.activePaneId));
    }
    if (ctrl && e.shiftKey && e.key.toLowerCase() === "a") {
  e.preventDefault();
  // Read live state, not the values captured when this handler was created.
  const ui = useUIStore.getState();
  const pane = ui.activePaneId;
  const chatIsOpen = pane === 2 ? ui.chatOpen2 : ui.chatOpen1;
  chatIsOpen ? ui.closeChat(pane) : ui.openChat(pane);
}
    if (ctrl && e.shiftKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      useUIStore.getState().setRefreshStatus("reloading");
      loadNotes().then(() => { useUIStore.getState().setRefreshStatus("reloaded"); });
    }
    if (ctrl && e.shiftKey && e.key.toLowerCase() === "g") {
  e.preventDefault();
  if (graphOpen) { graphViewRef.current?.animatedClose(); } else { openGraph(); }
}
if (ctrl && e.shiftKey && e.key.toLowerCase() === "c") {
  e.preventDefault();
  if (calendarOpen) { calendarViewRef.current?.animatedClose(); } else { openCalendar(); }
}
    if (ctrl && e.key === ",") { e.preventDefault(); openSettings(); }
    // Ctrl+Shift+D: open the share dialog for the note open in the active pane (UI-A2).
    if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      shareActiveNote();
    }
    // Ctrl+Shift+M: toggle "Shared with me" (UI-B), same effect as its rail button.
    if (ctrl && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") {
      e.preventDefault();
      const ui = useUIStore.getState();
      if (ui.sharedOpen) ui.closeShared();
      else ui.openShared();
    }
  }, [dbReady, togglePalette, toggleSidebarPanel, toggleFileTree, openBacklinks, closeBacklinks, openOutline, closeOutline,
    openShortcuts, openSettings, closeActiveTab, cycleTab, graphOpen, openGraph, calendarOpen, openCalendar, activePaneId, loadNotes, backlinkActive, outlineActive,  reopenClosedTab, openTab, openTabInPane2]);
    
  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  async function createNewNoteInNewTab(asChild = true) {
    const parentId = asChild ? (useNoteStore.getState().activeNoteId ?? undefined) : undefined;
    const ui = useUIStore.getState();
    // Open an empty tab first; createNote then fills THAT tab by id, so rapid
    // presses cannot fill each other's tabs.
    const pane = ui.splitOpen && ui.activePaneId === 2 ? 2 : 1;
    const tab = pane === 2 ? ui.openEmptyTabInPane2() : ui.openEmptyTab();
    await useNoteStore.getState().createNote(parentId ? { parent_id: parentId } : {}, { tabId: tab.id, pane });
  }

  function noteSlug(title: string): string {
    return title.replace(/[^a-z0-9]/gi, "-").toLowerCase();
  }

  const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;

  useEffect(() => {
    useUIStore.getState().setExportHandlers({
      exportAll: async () => {
        setExporting(true);
        try { await exportNotesToFile(JSON.stringify(notes, null, 2), "idemora-export.json"); }
        catch (err) { console.error("Export failed:", err); } finally { setExporting(false); }
      },
      exportNoteJson: async (noteId?: string) => {
        const target = (noteId ? notes.find((n) => n.id === noteId) : null) ?? activeNote;
        if (!target) return;
        setExporting(true);
        try { await exportNotesToFile(JSON.stringify([target], null, 2), `${noteSlug(target.title)}.json`); }
        catch (err) { console.error("Export failed:", err); } finally { setExporting(false); }
      },
      exportNoteMarkdown: async (noteId?: string) => {
        const target = (noteId ? notes.find((n) => n.id === noteId) : null) ?? activeNote;
        if (!target) return;
        setExporting(true);
        try {
          // Use the live editor when the note is open so an edit still inside the autosave delay is included
          const liveEditor = useUIStore.getState().getEditorForNote(target.id);
          const liveContent = liveEditor && !liveEditor.isDestroyed
            ? JSON.stringify(liveEditor.getJSON())
            : (target.content ?? "");
          const md = prosemirrorToMarkdown(target.title, liveContent, target.tags, target.frontmatter);
          await exportNotesToFile(md, `${noteSlug(target.title)}.md`);
        } catch (err) { console.error("Export failed:", err); } finally { setExporting(false); }
      },
      exportNotePdf: async (noteId?: string) => {
        const target = (noteId ? notes.find((n) => n.id === noteId) : null) ?? activeNote;
        if (!target) return;
        try {
          const liveEditor = useUIStore.getState().getEditorForNote(target.id);
          const liveContent = liveEditor && !liveEditor.isDestroyed
            ? JSON.stringify(liveEditor.getJSON())
            : (target.content ?? "");
          await exportToPdf(target.title, liveContent);
        }
        catch (err) { console.error("Export failed:", err); }
      },
      exportNoteDocx: async (noteId?: string) => {
        const target = (noteId ? notes.find((n) => n.id === noteId) : null) ?? activeNote;
        if (!target) return;
        setExporting(true);
        setExportNotice("Toggles, callouts, and dynamic views will be flattened to plain text/formatting for Word compatibility.");
        try {
          const liveEditor = useUIStore.getState().getEditorForNote(target.id);
          const liveContent = liveEditor && !liveEditor.isDestroyed
            ? JSON.stringify(liveEditor.getJSON())
            : (target.content ?? "");
          const bytes = await exportToDocx(target.title, liveContent);
          await exportDocxToFile(bytes, `${noteSlug(target.title)}.docx`);
        } catch (err) { console.error("Export failed:", err); } finally {
          setExporting(false);
          setTimeout(() => setExportNotice(null), 4000);
        }
      },
    });
  }, [notes, activeNote]);

  function renderPane(paneId: 1 | 2) {
  const paneTabs        = paneId === 1 ? tabs        : pane2Tabs;
  const paneActiveTabId = paneId === 1 ? activeTabId : pane2ActiveTabId;

  // Panels (tags, backlinks, outline, chat) render in the shared slot, see renderPanelSlot

  return (
    <div
      className="flex flex-1 overflow-hidden min-w-0 min-h-0"
      onMouseDown={() => { if (activePaneId !== paneId) setActivePaneId(paneId); }}
    >
      {/* Editor column */}
      <div className="flex flex-col flex-1 overflow-hidden min-w-0 min-h-0">
        <div className="flex-1 flex overflow-hidden relative">
          <div className="flex-1 flex overflow-hidden relative min-w-0">
            <EmptyState paneId={paneId} hasTabs={paneTabs.length > 0} />
            {paneTabs.map((tab) => {
              const isActive = tab.id === paneActiveTabId;
              return (
                <TabContent
                  key={tab.id}
                  tab={tab}
                  isActive={isActive}
                  notes={notes}
                  paneId={paneId}
                  scrollPositions={scrollPositions}
                />
              );
            })}
          </div>
          {(paneId === 1 ? pane1FileTreeOpen : pane2FileTreeOpen) && <FileTreePanel paneId={paneId} />}
        </div>
      </div>

    </div>
  );
}

  // One shared panel slot on the window's right edge. It always shows the
  // panels of the active pane; each pane remembers which panels it has open.
  function renderPanelSlot() {
    const p = activePaneId;
    const paneTabs        = p === 1 ? tabs : pane2Tabs;
    const paneActiveTabId = p === 1 ? activeTabId : pane2ActiveTabId;
    const noteId          = paneTabs.find((t) => t.id === paneActiveTabId)?.noteId ?? null;
    const tagsOpen        = p === 1 ? pane1TagsOpen      : pane2TagsOpen;
    const backlinksOpen   = p === 1 ? pane1BacklinksOpen : pane2BacklinksOpen;
    const outlineOpen     = p === 1 ? pane1OutlineOpen   : pane2OutlineOpen;
    const chatIsOpen      = p === 1 ? chatOpen1          : chatOpen2;
    if (!tagsOpen && !backlinksOpen && !outlineOpen && !(chatIsOpen && noteId)) return null;
    return (
      <div className="flex shrink-0 border-l border-idemora-border">
        {tagsOpen && <TagsPanel />}
        {backlinksOpen && noteId && <BacklinksPanel noteId={noteId} paneId={p} />}
        {outlineOpen && activeEditors[p] && noteId && (
          <OutlinePanel editor={activeEditors[p]} paneId={p} noteId={noteId} />
        )}
        {chatIsOpen && noteId && <ChatPanel noteId={noteId} paneId={p} />}
      </div>
    );
  }

  // ── Error / loading screens ───────────────────────────────────────────────
  if (dbError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-idemora-bg-primary p-8">
        <div className="max-w-md text-center space-y-3">
          <p className="text-base font-semibold text-red-500">Failed to initialize database</p>
          <p className="text-sm text-idemora-text-muted font-mono bg-idemora-bg-secondary p-3 rounded-lg border border-idemora-border break-all">{dbError}</p>
          <p className="text-sm text-idemora-text-faint">Check the console for more details.</p>
        </div>
      </div>
    );
  }

  if (!dbReady || !notesLoaded) {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-idemora-bg-primary">
      <p className="text-base text-idemora-text-muted">Idemora</p>
    </div>
  );
}

  // ── Main render ───────────────────────────────────────────────────────────
  return (
    <>
      <OnboardingModal isOpen={showOnboarding} onComplete={handleOnboardingComplete} />
      {/* PATCH: 4. Mount the modal alongside <OnboardingModal> in the return */}
      <AISetupModal isOpen={showAISetup} onClose={() => setShowAISetup(false)} />

      <div className="flex h-screen w-screen flex-col overflow-hidden bg-idemora-bg-primary text-idemora-text-normal">

        {/* ── Header — full width across the top ── */}
        <header
          data-tauri-drag-region
          className="flex items-center h-11 shrink-0 z-50 bg-idemora-bg-header select-none"
        >
          {/* LEFT ZONE */}
          <div
            className="flex items-center gap-1 px-2 shrink-0 overflow-hidden transition-[width] duration-150 ease-in-out"
            style={{ width: `${leftZoneWidth}px` }}
          >
            <button
              onClick={() => toggleSidebarPanel(useUIStore.getState().activeSidebarPanel ?? "notes")}
              title={panelOpen ? "Collapse sidebar" : "Expand sidebar"}
              className={`shrink-0 w-8 h-8 flex items-center justify-center rounded-md transition-colors duration-150
                ${panelOpen
                  ? "text-idemora-text-normal bg-blue-500/10"
                  : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
            >
              <svg width="20" height="20" viewBox="0 0 20 20">
                <rect x="1" y="1" width="18" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M4.5 4 Q3 4 3 6.5 L3 13.5 Q3 16 4.5 16 L7 16 Q8.5 16 8.5 14.5 L8.5 5.5 Q8.5 4 7 4 Z" fill="currentColor" opacity={panelOpen ? 1 : 0.4}/>
              </svg>
            </button>

            {panelOpen && <SidebarPanelButtons />}
          </div>

          {/* CENTER ZONE - TABS */}
          <TabBar />

          {/* RIGHT ZONE - REORDERED: Power switch FIRST, then sliding buttons */}
          <div className="flex items-center gap-1 px-2 shrink-0">
            
            

            {/* Toggle: only shows or hides the panel buttons. It never opens or closes a panel. */}
            <button
              onClick={() => toggleRightPanel()}
              title={rightPanelOpen ? "Hide panel buttons" : "Show panel buttons"}
              className={`shrink-0 w-8 h-8 flex items-center justify-center rounded-md transition-all duration-150
                ${rightPanelOpen
                  ? "text-blue-500 bg-blue-500/10"
                  : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" style={{ transform: "scaleX(-1)" }}>
                <rect x="1" y="1" width="18" height="18" rx="4" fill="none" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M4.5 4 Q3 4 3 6.5 L3 13.5 Q3 16 4.5 16 L7 16 Q8.5 16 8.5 14.5 L8.5 5.5 Q8.5 4 7 4 Z" fill="currentColor" opacity={rightPanelOpen ? 1 : 0.4}/>
              </svg>
            </button>

            {/* Panel buttons: collapse with the toggle */}
            <div
              className={`flex items-center gap-1 transition-all duration-200 ease-in-out overflow-hidden ${
                rightPanelOpen ? "w-auto opacity-100 ml-0" : "w-0 opacity-0 -ml-1"
              }`}
            >
              {/* Tags button */}
              <button
                onClick={() => {
                  tagsActive ? closeTags(activePaneId) : openTags(activePaneId);
                }}
                className={`relative w-8 h-8 flex items-center justify-center rounded-md transition-colors shrink-0 ${
                  tagsActive 
                    ? "text-idemora-text-normal" 
                    : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
              >
                {tagsActive && <span className="absolute bottom-1 left-2 right-2 h-0.5 rounded-full bg-blue-500" />}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M2 2h6.5l8 8-6.5 6.5-8-8V2z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
                  <circle cx="5.5" cy="5.5" r="1.2" fill="currentColor"/>
                </svg>
              </button>

              {/* Backlinks button */}
              <button
                onClick={() => backlinkActive ? closeBacklinks(activePaneId) : openBacklinks(activePaneId)}
                className={`relative w-8 h-8 flex items-center justify-center rounded-md transition-colors shrink-0 ${
                  backlinkActive 
                    ? "text-idemora-text-normal" 
                    : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
              >
                {backlinkActive && <span className="absolute bottom-1 left-2 right-2 h-0.5 rounded-full bg-blue-500" />}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M11.5 5h-5a1.5 1.5 0 00-1.5 1.5v5a1.5 1.5 0 001.5 1.5h5a1.5 1.5 0 001.5-1.5V8.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                  <path d="M9 2.5h5v5M13.5 2.5L9 7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>

              {/* Outline button */}
              <button
                onClick={() => outlineActive ? closeOutline(activePaneId) : openOutline(activePaneId)}
                className={`relative w-8 h-8 flex items-center justify-center rounded-md transition-colors shrink-0 ${
                  outlineActive 
                    ? "text-idemora-text-normal" 
                    : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
              >
                {outlineActive && <span className="absolute bottom-1 left-2 right-2 h-0.5 rounded-full bg-blue-500" />}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M2.5 4.5h13M2.5 9h9M2.5 13.5h11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                </svg>
              </button>
              {/* Chat toggle - same style as tags, backlinks and outline */}
              <button
                onClick={() => {
                  const { openChat, closeChat } = useUIStore.getState();
                  chatActive ? closeChat(activePaneId) : openChat(activePaneId);
                }}
                title="AI Chat (Ctrl+Shift+A)"
                className={`relative w-8 h-8 flex items-center justify-center rounded-md transition-colors shrink-0 ${
                  chatActive
                    ? "text-idemora-text-normal"
                    : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/6 dark:hover:bg-white/7"
                }`}
              >
                {chatActive && <span className="absolute bottom-1 left-2 right-2 h-0.5 rounded-full bg-blue-500" />}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <path d="M2.5 2.5h13a1.5 1.5 0 011.5 1.5v8a1.5 1.5 0 01-1.5 1.5h-4.5l-4 2.5v-2.5h-4.5A1.5 1.5 0 011 12V4a1.5 1.5 0 011.5-1.5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/>
                  <path d="M5.5 8h7M5.5 5.5h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                </svg>
              </button>
            </div>
            

            {/* Separator line */}
            <div className="w-px h-5 bg-idemora-border/50 mx-1 shrink-0" />

            {/* Conflict badge: only renders when a note needs review */}
            <ConflictBadge />

            {/* WINDOW CONTROLS */}
            <button onClick={async () => (await getCurrentWindow()).minimize()} className="w-8 h-8 flex items-center justify-center rounded-md text-idemora-text-muted hover:bg-black/6 dark:hover:bg-white/7 transition-colors">
              <svg width="14" height="14" viewBox="0 0 14 2" fill="none"><rect width="14" height="1.5" fill="currentColor"/></svg>
            </button>

            <button 
              onClick={async () => {
                const w = getCurrentWindow();
                (await w.isMaximized()) ? await w.unmaximize() : await w.maximize();
              }} 
              className="w-8 h-8 flex items-center justify-center rounded-md text-idemora-text-muted hover:bg-black/6 dark:hover:bg-white/7 transition-colors"
            >
              {isWindowMaximized ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M3.5 1.5h7a2 2 0 012 2v7a2 2 0 01-2 2h-7a2 2 0 01-2-2v-7a2 2 0 012-2z" stroke="currentColor" strokeWidth="1.3" fill="none"/>
                  <path d="M5 5l4 4M9 5l-4 4" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <rect x="1.5" y="1.5" width="11" height="11" stroke="currentColor" strokeWidth="1.3" fill="none"/>
                </svg>
              )}
            </button>

            <button onClick={async () => (await getCurrentWindow()).close()} className="w-8 h-8 flex items-center justify-center rounded-md text-idemora-text-muted hover:bg-red-500/80 hover:text-white transition-colors">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2.5 2.5l9 9M11.5 2.5l-9 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
            </button>
          </div>
        </header>

        <TipsPanel />
        <ForgottenNoteBar />
        <DeadlineResurfaceBar />

 

        <div className="flex flex-1 overflow-hidden">
          <Sidebar />
          
          <main className="flex-1 flex overflow-hidden min-w-0">
  <div className="flex-1 flex flex-col min-w-0">
    <div className="flex-1 flex overflow-hidden">
      {renderPane(1)}
      {splitOpen && <><SplitDivider />{renderPane(2)}</>}
    </div>
  </div>
  {renderPanelSlot()}
</main>
        </div>
      </div>

      <CommandPalette />
      <GlobalTooltip />
      <KeyboardShortcuts />
      <ImportModal />
      <SettingsModal />
      <VaultSyncGate />
      <FollowHost />
       

      {graphOpen    && <GraphView    ref={graphViewRef}    initialFocusNoteId={graphFocusNoteId} />}
{calendarOpen && <CalendarView ref={calendarViewRef} />}
      {sharedOpen   && <SharedWithMeView />}

      {exporting && (
        <div className="fixed bottom-4 right-4 z-50 px-3 py-2 rounded-lg bg-idemora-bg-secondary border border-idemora-border text-idemora-text-muted shadow-lg animate-pulse">
          Exporting…
        </div>
      )}

      {!exporting && exportNotice && (
        <div className="fixed bottom-4 right-4 z-50 max-w-xs px-3 py-2 rounded-lg bg-idemora-bg-secondary border border-idemora-border text-idemora-text-muted shadow-lg text-sm">
          {exportNotice}
        </div>
      )}

      {updateVersion && (
        <UpdateToast version={updateVersion} onDismiss={() => setUpdateVersion(null)} />
      )}

      <MoveBlockModal
        open={moveBlockOpen}
        onClose={() => setMoveBlockOpen(false)}
        onConfirm={handleMoveBlockConfirm}
      />
    </>
  );
}

