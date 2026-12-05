// src/features/sharing/components/SharedWithMeView.tsx
//
// M6 slice 6.3: the "Shared with me" overlay (shell). Opens from the left rail like Calendar.
// Slice 6.3 shows the list and the header of the selected share; the tree and the read-only
// document arrive in 6.4. Memory only: nothing is written to the local vault (M6 isolation rule).
// UI-B: one scrolling column of shares grouped by author (SharedShareList), the selected share's
// tree expanding under its own card, a toolbar with back / forward, a breadcrumb and Clone above
// the document. Hover follows the app pattern (handoff section 1, F137).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useSharedWithMeStore } from "@/features/sharing/store/useSharedWithMeStore";
import { useSharedReaderStore } from "@/features/sharing/store/useSharedReaderStore";
import { SharedTree } from "@/features/sharing/components/SharedTree";
import { SharedShareList } from "@/features/sharing/components/SharedShareList";
import { SharedBreadcrumb } from "@/features/sharing/components/SharedBreadcrumb";
import { SharedDocument } from "@/features/sharing/components/SharedDocument";
import { CloneButton } from "@/features/sharing/components/CloneButton";
import { groupSharesByAuthor, pathToNode } from "@/features/sharing/lib/sharedColumn";
import {
  SHARED_EMPTY,
  SHARED_LOADING,
  SHARED_NO_ACCESS,
  SHARED_NOTE_GONE,
  SHARED_PICK,
  SHARED_READ_ONLY_BANNER,
  SHARED_REFRESH,
  SHARED_SIGNED_OUT,
  SHARED_TITLE,
  SHARED_TRY_AGAIN,
  SHARED_UNTITLED,
  sharedByLine,
  sharedLoadErrorText,
} from "@/features/sharing/lib/sharedWithMeText";

const TRANSITION_MS = 260;

// The app's standard hover (no theme background class on the element, so it shows in light and dark).
const HOVER = "hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";
const TEXT_BTN = `px-2.5 py-1 text-sm rounded-md border border-idemora-border text-idemora-text-normal ${HOVER} disabled:opacity-50 transition-colors`;
const MUTED_TO_NORMAL =
  "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)]";
const ICON_BTN = "w-7 h-7 flex items-center justify-center rounded-md transition-colors";

export function SharedWithMeView() {
  const closeShared = useUIStore((s) => s.closeShared);
  const signedIn = useSyncStore((s) => s.session !== null);

  const status = useSharedWithMeStore((s) => s.status);
  const items = useSharedWithMeStore((s) => s.items);
  const errorKind = useSharedWithMeStore((s) => s.errorKind);
  const selectedRootId = useSharedWithMeStore((s) => s.selectedRootId);
  const lostRootId = useSharedWithMeStore((s) => s.lostRootId);

  const treeStatus = useSharedReaderStore((s) => s.treeStatus);
  const tree = useSharedReaderStore((s) => s.tree);
  const treeErrorKind = useSharedReaderStore((s) => s.treeErrorKind);
  const noteId = useSharedReaderStore((s) => s.noteId);
  const noteStatus = useSharedReaderStore((s) => s.noteStatus);
  const note = useSharedReaderStore((s) => s.note);
  const noteErrorKind = useSharedReaderStore((s) => s.noteErrorKind);
  const canBack = useSharedReaderStore((s) => s.backStack.length > 0);
  const canForward = useSharedReaderStore((s) => s.forwardStack.length > 0);

  const [mounted, setMounted] = useState(false);
  const docScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Load when the view opens (and again if the person signs in while it is open).
  useEffect(() => {
    const st = useSharedWithMeStore.getState();
    if (signedIn) void st.load();
    else st.reset();
  }, [signedIn]);

  // Closing the view forgets everything (decision 219).
  useEffect(() => {
    return () => {
      useSharedWithMeStore.getState().reset();
      useSharedReaderStore.getState().reset();
    };
  }, []);

  // Picking a share in the list opens it (tree, then its root note); no share picked clears it.
  useEffect(() => {
    const reader = useSharedReaderStore.getState();
    if (selectedRootId) void reader.openShare(selectedRootId);
    else reader.reset();
  }, [selectedRootId]);

  // A new note starts at the top.
  useEffect(() => {
    docScrollRef.current?.scrollTo({ top: 0 });
  }, [note?.id]);

  async function refreshAll() {
    await useSharedWithMeStore.getState().load();
    if (useSharedWithMeStore.getState().selectedRootId) await useSharedReaderStore.getState().refresh();
  }

  const handleClose = useCallback(() => {
    setMounted(false);
    setTimeout(() => closeShared(), TRANSITION_MS);
  }, [closeShared]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      handleClose();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [handleClose]);

  // Alt+Left / Alt+Right move back and forward inside the share (6.5).
  useEffect(() => {
    function onNav(e: KeyboardEvent) {
      if (!e.altKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        void useSharedReaderStore.getState().back();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        void useSharedReaderStore.getState().forward();
      }
    }
    window.addEventListener("keydown", onNav, true);
    return () => window.removeEventListener("keydown", onNav, true);
  }, []);

  const selected = items.find((i) => i.rootId === selectedRootId) ?? null;
  const loading = status === "loading";
  const groups = useMemo(() => groupSharesByAuthor(items), [items]);

  // Picking the open share again goes back to its root note; picking another opens that share.
  function pickShare(rootId: string) {
    if (rootId === useSharedWithMeStore.getState().selectedRootId) {
      void useSharedReaderStore.getState().visit(rootId);
    } else {
      useSharedWithMeStore.getState().select(rootId);
    }
  }

  function renderList() {
    if (!signedIn) {
      return <p className="px-3 py-3 text-sm text-idemora-text-muted">{SHARED_SIGNED_OUT}</p>;
    }
    if (status === "error") {
      return (
        <div className="px-3 py-3 flex flex-col gap-2 items-start">
          <p className="text-sm text-red-500">{sharedLoadErrorText(errorKind === "offline" ? "offline" : "other")}</p>
          <button
            onClick={() => void refreshAll()}
            className={TEXT_BTN}
          >
            {SHARED_TRY_AGAIN}
          </button>
        </div>
      );
    }
    if ((status === "idle" || loading) && items.length === 0) {
      return <p className="px-3 py-3 text-sm text-idemora-text-muted">{SHARED_LOADING}</p>;
    }
    if (items.length === 0) {
      return <p className="px-3 py-3 text-sm text-idemora-text-muted">{SHARED_EMPTY}</p>;
    }
    const treeUnder =
      treeStatus === "ready" && tree ? (
        <SharedTree
          key={tree.id}
          tree={tree}
          hideRoot
          selectedId={noteId}
          onSelect={(id) => void useSharedReaderStore.getState().visit(id)}
        />
      ) : treeStatus === "loading" ? (
        <p className="pl-7 pr-3 pb-2 text-xs text-idemora-text-muted">{SHARED_LOADING}</p>
      ) : null;
    return (
      <SharedShareList
        groups={groups}
        selectedRootId={selectedRootId}
        rootNoteOpen={selected !== null && noteId === selected.rootId}
        onPick={pickShare}
        expanded={treeUnder}
        now={Date.now()}
      />
    );
  }

  function errorBlock(kind: "offline" | "other" | null, retry: () => void) {
    return (
      <div className="px-6 py-4 flex flex-col gap-2 items-start">
        <p className="text-sm text-red-500">{sharedLoadErrorText(kind === "offline" ? "offline" : "other")}</p>
        <button
          onClick={retry}
          className={TEXT_BTN}
        >
          {SHARED_TRY_AGAIN}
        </button>
      </div>
    );
  }

  function renderRight() {
    // The open share was removed by its author: say so instead of going blank (6.6-A).
    if (signedIn && !selected && lostRootId) {
      return <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_NO_ACCESS}</p>;
    }
    if (!signedIn || !selected) {
      return signedIn && items.length > 0 ? (
        <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_PICK}</p>
      ) : null;
    }
    if (treeStatus === "no_access") {
      return <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_NO_ACCESS}</p>;
    }
    if (treeStatus === "error") {
      return errorBlock(treeErrorKind, () => void useSharedReaderStore.getState().refresh());
    }
    const byline = sharedByLine({ handle: selected.authorHandle, displayName: selected.authorName }, selected.viaText);
    if (noteStatus === "gone") {
      return <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_NOTE_GONE}</p>;
    }
    if (noteStatus === "no_access") {
      return <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_NO_ACCESS}</p>;
    }
    if (noteStatus === "error") {
      return errorBlock(noteErrorKind, () => void useSharedReaderStore.getState().retryNote());
    }
    if (!note) {
      return <p className="px-6 py-4 text-sm text-idemora-text-muted">{SHARED_LOADING}</p>;
    }
    const path = pathToNode(tree, note.id);
    return (
      <div>
        {/* Toolbar: back / forward inside the share, the path to this note, then Clone (M7, decision 221) */}
        <div className="sticky top-0 z-10 flex items-center gap-1 px-4 py-2 border-b border-idemora-border bg-idemora-bg-primary">
          <button
            onClick={() => void useSharedReaderStore.getState().back()}
            disabled={!canBack}
            title="Back (Alt+Left)"
            aria-label="Back"
            className={`${ICON_BTN} ${canBack ? `${MUTED_TO_NORMAL} ${HOVER}` : "text-idemora-text-faint opacity-40 cursor-default"}`}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => void useSharedReaderStore.getState().forward()}
            disabled={!canForward}
            title="Forward (Alt+Right)"
            aria-label="Forward"
            className={`${ICON_BTN} ${canForward ? `${MUTED_TO_NORMAL} ${HOVER}` : "text-idemora-text-faint opacity-40 cursor-default"}`}
          >
            <ChevronRight size={16} />
          </button>
          <div className="flex-1 min-w-0 ml-2">
            <SharedBreadcrumb path={path} onSelect={(id) => void useSharedReaderStore.getState().visit(id)} />
          </div>
          <div data-shared-actions className="shrink-0 flex items-center gap-1">
            <CloneButton noteId={note.id} title={note.title || SHARED_UNTITLED} />
          </div>
        </div>
        <div className="px-6 py-4">
          <h2 className="text-xl font-semibold text-idemora-text-normal truncate">
            {note.title || SHARED_UNTITLED}
          </h2>
          <p className="mt-1 text-sm text-idemora-text-muted">{byline}</p>
          <div className="mt-4">
            <SharedDocument
              content={note.content}
              onNavigate={(id) => void useSharedReaderStore.getState().visit(id)}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        data-overlay-sentinel
        onClick={handleClose}
        style={{
          position: "fixed", inset: 0, zIndex: 49,
          background: "rgba(0,0,0,0.4)",
          opacity: mounted ? 1 : 0,
          transition: `opacity ${TRANSITION_MS}ms ease`,
        }}
      />
      <div
        style={{
          position: "fixed", top: 0, left: 0, bottom: 0, width: "85%", zIndex: 50,
          display: "flex", flexDirection: "column",
          background: "var(--color-bg-primary, #0f0f0f)",
          transform: mounted ? "translateX(0)" : "translateX(-100%)",
          transition: `transform ${TRANSITION_MS}ms cubic-bezier(0.32, 0.72, 0, 1)`,
          boxShadow: mounted ? "4px 0 32px rgba(0,0,0,0.4)" : "none",
        }}
      >
        {/* Permanent read-only line, with the close button */}
        <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-idemora-border bg-idemora-bg-secondary">
          <span className="text-sm text-idemora-text-muted">{SHARED_READ_ONLY_BANNER}</span>
          <button
            onClick={handleClose}
            className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${MUTED_TO_NORMAL} ${HOVER}`}
            title="Close (Esc)"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M2.5 2.5l9 9M11.5 2.5l-9 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Left column: one scrolling list; the open share's tree sits under its own card */}
          <div className="flex flex-col w-80 shrink-0 min-h-0 border-r border-idemora-border">
            <div className="flex items-center justify-between px-3 py-2 border-b border-idemora-border">
              <span className="text-sm font-medium text-idemora-text-normal">{SHARED_TITLE}</span>
              {signedIn && (
                <button
                  onClick={() => void refreshAll()}
                  disabled={loading}
                  className={`px-2 py-0.5 text-xs rounded-md border border-idemora-border disabled:opacity-50 transition-colors ${MUTED_TO_NORMAL} ${HOVER}`}
                >
                  {SHARED_REFRESH}
                </button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">{renderList()}</div>
          </div>

          {/* Right column */}
          <div ref={docScrollRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto">
            {renderRight()}
          </div>
        </div>
      </div>
    </>
  );
}
