// src/features/editor/hooks/useAutoSave.ts
//
// CRITICAL: This hook ONLY triggers autosave on REAL user input.
// Programmatic setContent() calls are blocked via contentLoadingRef.
//
// The transaction event is used instead of update because it provides
// access to transaction metadata, allowing us to distinguish between
// user typing and programmatic changes.
//
// With key={noteId} on Editor, every note navigation unmounts and remounts
// the editor. The unmount flush (bottom of this file) is therefore the
// primary mechanism for saving content on navigation — the debounce timer
// may not have fired yet when the user switches notes quickly.
//
// isActiveTab is kept to prevent the display:none-hidden editor from
// scheduling saves while it's not visible, but it's a secondary concern.
//
// The embedding pipeline is fully decoupled from the save path via
// setTimeout(fn, 0) — content save completes and unblocks the editor
// before any indexing work begins.

import { useEffect, useRef, useCallback } from "react";
import { Editor } from "@tiptap/react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useAppSettings } from "@/features/ui/store/useAppSettings";
import { syncNoteBlocks } from "@/features/notes/db/queries";
import { writeBlockRevisionSnapshot } from "@/features/notes/lib/blockRevisioning";
import { pushToHostedSync } from "@/features/sync/lib/pushToHostedSync";
import { nudgeIndexer } from "@/features/ai/lib/indexer";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { registerEditor, trackSave } from "@/features/editor/lib/pendingSaves";
import { addLiveEditor } from "@/features/editor/lib/liveEditors";

const HARD_CAP_MS = 30_000;

// WKWebView (Tauri on macOS) has no native requestIdleCallback — only
// WebView2/Chromium (Tauri on Windows) does. Falling back to a bare
// setTimeout(fn, 0) can still fire before the browser paints the "typing
// stopped" visual, letting the heavy save work race the pause moment on
// Mac the same way it did before this fix, just less predictably. Waiting
// on requestAnimationFrame first guarantees a paint has happened, so the
// deferred work — with or without native idle support — never lands
// before the pause is visually settled.
function scheduleIdle(callback: () => void): void {
  if (typeof window !== "undefined" && "requestIdleCallback" in window) {
    window.requestIdleCallback(callback, { timeout: 300 });
    return;
  }
  if (typeof window !== "undefined" && "requestAnimationFrame" in window) {
    requestAnimationFrame(() => { setTimeout(callback, 0); });
    return;
  }
  setTimeout(callback, 0);
}

interface UseAutoSaveOptions {
  editor:          Editor | null;
  noteId:          string | null;
  isActiveTab:     boolean;
  onSaveComplete?: (content: string, noteId: string) => void;
  suppressSave?:   React.MutableRefObject<boolean>;
  contentLoading?: React.MutableRefObject<boolean>;
}

export function useAutoSave({
  editor,
  noteId,
  isActiveTab,
  onSaveComplete,
  suppressSave,
  contentLoading,
}: UseAutoSaveOptions): void {
  const updateNote    = useNoteStore((s) => s.updateNote);
  const setSaveStatus = useUIStore((s) => s.setSaveStatus);
  const autosaveDelay = useAppSettings((s) => s.settings.autosaveDelay);
  const dbSettled     = useNoteStore((s) => s.dbSettled);

  const debounceTimer    = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hardCapTimer     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDirty          = useRef(false);
  const retryCount       = useRef(0);
  const retryTimer       = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savePending      = useRef(false); // a save was scheduled (idle callback) but has not run yet
  const isActiveTabRef   = useRef(isActiveTab);
  const autosaveDelayRef = useRef(autosaveDelay);
  const dbSettledRef     = useRef(dbSettled);

  useEffect(() => { isActiveTabRef.current = isActiveTab; }, [isActiveTab]);
  useEffect(() => { autosaveDelayRef.current = autosaveDelay; }, [autosaveDelay]);
  useEffect(() => { dbSettledRef.current = dbSettled; }, [dbSettled]);

  const clearTimers = useCallback(() => {
    if (debounceTimer.current) { clearTimeout(debounceTimer.current); debounceTimer.current = null; }
    if (hardCapTimer.current)  { clearTimeout(hardCapTimer.current);  hardCapTimer.current  = null; }
    if (retryTimer.current)    { clearTimeout(retryTimer.current);    retryTimer.current    = null; }
  }, []);

  // ── runScheduledBackupIfDue ───────────────────────────────────────────────

  const runScheduledBackupIfDue = useCallback(async () => {
    try {
      const { runScheduledBackupIfDue: backupFn } = await import("@/features/backup/lib/scheduler");
      await backupFn();
    } catch (err) {
      console.warn("[AutoSave] backup trigger failed:", err);
    }
  }, []);

  // ── runEmbeddingPipeline ──────────────────────────────────────────────────
  // syncNoteBlocks handles chunking, hash-based skip, and job enqueueing
  // internally. Only changed blocks produce embedding jobs.

  const runEmbeddingPipeline = useCallback((savedNoteId: string, content: string) => {
    if (!useAIStore.getState().enabled) return;
    setTimeout(async () => {
      try {
        await syncNoteBlocks(savedNoteId, content);
        nudgeIndexer();
      } catch (err) {
        console.warn("[AutoSave] embedding enqueue failed:", err);
      }
    }, 2000);
  }, []);

  // ── runBlockRevisionSnapshot ─────────────────────────────────────────────
  // Decoupled the same way as the embedding pipeline — not needed for the
  // save itself to succeed, only for later sync/reconciliation.
  const runBlockRevisionSnapshot = useCallback((savedNoteId: string, content: string) => {
    setTimeout(async () => {
      try {
        await writeBlockRevisionSnapshot(savedNoteId, content);
      } catch (err) {
        console.warn("[AutoSave] block revision snapshot failed:", err);
      }
    }, 500);
  }, []);

  // ── runHostedPush ────────────────────────────────────────────────────────
  // Third fire-and-forget step, same pattern as above. Delayed past the
  // 500ms block-snapshot write so this revision's snapshot rows exist locally
  // by the time pushToHostedSync reads them. Never blocks or fails the save:
  // failures go to the 4c retry queue, not back to the editor.
  const runHostedPush = useCallback((savedNoteId: string) => {
    setTimeout(() => {
      pushToHostedSync(savedNoteId).catch((err) => {
        console.warn("[AutoSave] hosted push failed:", err);
      });
    }, 1500);
  }, []);

  // ── save ──────────────────────────────────────────────────────────────────

const save = useCallback(() => {
  if (!editor || !noteId || !isDirty.current) return;
  if (!isActiveTabRef.current) return;
  if (suppressSave?.current) return;
  if (contentLoading?.current) return;
  if (!dbSettledRef.current) return;
  clearTimers();
  isDirty.current = false;
  setSaveStatus("saving");

  // The actual getJSON()/getText() serialization is deferred off this
  // tick — this callback fires exactly when the debounce timer elapses,
  // i.e. exactly when the user pauses, so running the (synchronous,
  // full-document) serialization inline here is what reads as "lag on
  // pause". requestIdleCallback lets the browser run it once the main
  // thread is actually free instead of blocking the pause moment itself.
  const performSave = () => {
    // Cancelled: the unmount flush already saved this content.
    if (!savePending.current) return;
    savePending.current = false;
    if (!editor || editor.isDestroyed) return;
    const content = JSON.stringify(editor.getJSON());
    if (content === '{"type":"doc","content":[]}') return;
    const plaintext = editor.getText();
    onSaveComplete?.(content, noteId);
    trackSave(noteId, updateNote(noteId, { content, plaintext }, true)).then(() => {
      retryCount.current = 0;
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 2_000);
      runEmbeddingPipeline(noteId, content);
      runBlockRevisionSnapshot(noteId, content);
      runHostedPush(noteId);
      runScheduledBackupIfDue();
    }, (err) => {
      console.error("[AutoSave] failed:", noteId, err);
      // The edit is not on disk: keep it dirty and retry, rather than
      // waiting for the next keystroke (which may never come).
      isDirty.current = true;
      setSaveStatus("error");
      if (retryCount.current < 3) {
        retryCount.current += 1;
        retryTimer.current = setTimeout(save, 1_500 * retryCount.current);
      }
    });
  };

  savePending.current = true;
  scheduleIdle(performSave);
}, [editor, noteId, updateNote, setSaveStatus, onSaveComplete, clearTimers, runEmbeddingPipeline, runBlockRevisionSnapshot, runHostedPush, runScheduledBackupIfDue, suppressSave, contentLoading]);

// ── scheduleSave ──────────────────────────────────────────────────────────

  const scheduleSave = useCallback(() => {
    if (contentLoading?.current) return;
    isDirty.current = true;
    if (!isActiveTabRef.current) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(save, autosaveDelayRef.current);
    if (!hardCapTimer.current) hardCapTimer.current = setTimeout(save, HARD_CAP_MS);
  }, [save, contentLoading]);

  // ── Ctrl/Cmd+S ────────────────────────────────────────────────────────────

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "s") return;
      if (!isActiveTabRef.current) return;
      e.preventDefault();
      if (!editor || !noteId || editor.isDestroyed) return;
      if (suppressSave?.current) return;
      if (contentLoading?.current) return;
      isDirty.current = true;
      save();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [save, editor, noteId, suppressSave, contentLoading]);

  // ── Force-save listener ───────────────────────────────────────────────────

  useEffect(() => {
    function handleForceSave() {
      if (!editor || !noteId || editor.isDestroyed) return;
      if (!isActiveTabRef.current) return;
      if (contentLoading?.current) return;
      isDirty.current = true;
      save();
    }
    window.addEventListener("idemora:force-save", handleForceSave);
    return () => window.removeEventListener("idemora:force-save", handleForceSave);
  }, [editor, noteId, save, contentLoading]);

  // ── Transaction handler ───────────────────────────────────────────────────

  useEffect(() => {
    if (!editor) return;

    const handler = ({ transaction }: { transaction: any }) => {
      if (!transaction.docChanged) return;
      if (transaction.getMeta("preventAutoSave")) return;
      const metaKeys = Object.keys(transaction.meta ?? {});
      if (metaKeys.length === 1 && metaKeys[0] === "preventUpdate") return;

      if (contentLoading?.current) {
        setTimeout(() => {
          if (!contentLoading?.current) scheduleSave();
        }, 50);
        return;
      }
      scheduleSave();
    };

    editor.on("transaction", handler);
    return () => { editor.off("transaction", handler); };
  }, [editor, scheduleSave, contentLoading]);

  // ── Flush on unmount ──────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      clearTimers();
      // A save that was scheduled but has not run yet counts as unsaved: its delayed
      // callback would find a destroyed editor and drop the edit.
      const hadScheduledSave = savePending.current;
      if ((isDirty.current || hadScheduledSave) && editor && noteId && !editor.isDestroyed) {
        if (suppressSave?.current) return;
        if (contentLoading?.current) return;
        const content = JSON.stringify(editor.getJSON());
        // Never flush empty stub
        if (content === '{"type":"doc","content":[]}') return;
        // Saving now, so the scheduled save must not run as well.
        savePending.current = false;
        const plaintext = editor.getText();
        // Same snapshot → push chain as performSave. The push reads snapshots at
        // the note's current revision, so the snapshot must be written first.
        // Both helpers are timer-based and don't depend on this component
        // staying mounted. (Embedding is still skipped here — pre-existing gap.)
        trackSave(noteId, updateNote(noteId, { content, plaintext }, true))
          .then(() => {
            runBlockRevisionSnapshot(noteId, content);
            runHostedPush(noteId);
          })
          .catch(console.error);
        runScheduledBackupIfDue();
      }
    };
  }, [editor, noteId, updateNote, clearTimers, suppressSave, contentLoading, runScheduledBackupIfDue, runBlockRevisionSnapshot, runHostedPush]);

  // ── Outside writes (the AI) ───────────────────────────────────────────────
  useEffect(() => {
    if (!editor || !noteId) return;
    let wasEditable = true;
    let locks = 0; // two writes can overlap (an edit and an Undo)
    return addLiveEditor(noteId, {
      setLocked(locked) {
        if (editor.isDestroyed) return;
        if (locked) {
          if (locks++ === 0) wasEditable = editor.isEditable;
          editor.setEditable(false, false);
        } else if (--locks === 0) {
          editor.setEditable(wasEditable, false);
        }
      },
      async flush() {
        if (editor.isDestroyed || !(isDirty.current || savePending.current)) return;
        const content = JSON.stringify(editor.getJSON());
        if (content === '{"type":"doc","content":[]}') return;
        clearTimers();
        savePending.current = false;
        isDirty.current = false;
        try {
          await trackSave(noteId, updateNote(noteId, { content, plaintext: editor.getText() }, true));
          onSaveComplete?.(content, noteId);
        } catch (err) {
          isDirty.current = true;
          throw err;
        }
      },
      reload(content) {
        if (editor.isDestroyed) return;
        clearTimers();
        savePending.current = false;
        isDirty.current = false;
        editor.chain()
          .setMeta("addToHistory", false)
          .setMeta("preventAutoSave", true)
          .setContent(JSON.parse(content), { emitUpdate: false })
          .run();
        onSaveComplete?.(content, noteId); // after setContent: it reads links from the editor
      },
    });
  }, [editor, noteId, updateNote, onSaveComplete, clearTimers]);

  // ── Editor registration ───────────────────────────────────────────────────
  // Declared AFTER the unmount flush on purpose: React runs cleanups in declaration
  // order, so the flush above has already been counted (trackSave) by the time this
  // registration is released. "Close it for me" waits on this, then on the saves.
  useEffect(() => {
    if (!noteId) return;
    return registerEditor(noteId);
  }, [noteId]);
}