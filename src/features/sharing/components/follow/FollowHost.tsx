// src/features/sharing/components/follow/FollowHost.tsx
//
// Tier 2 (T2.3): mounted once in App.tsx. Keeps the follow rows fresh, runs the checks (on start
// once sync is idle, on window focus, every minute while the Updates dialog is open: the pure
// rules in followSchedule decide whether each one runs) and owns the Updates dialog. Renders
// nothing when there is no dialog.

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useFollowStore } from "@/features/sharing/store/useFollowStore";
import { UpdatesDialog } from "@/features/sharing/components/follow/UpdatesDialog";

const TICK_POLL_MS = 60_000;

export function FollowHost() {
  const session = useSyncStore((s) => s.session);
  const syncBusy = useUIStore((s) => s.syncBusy);
  // T2.8: a clone with no follow row yet also needs a check (it creates the row).
  const hasRows = useFollowStore((s) => s.rows.length > 0 || s.pendingBackfill);
  const dialogRootId = useFollowStore((s) => s.dialogRootId);
  // The set of notes changes when something is cloned, trashed or restored; reload then.
  const noteCount = useNoteStore((s) => s.notes.length);
  const trashCount = useNoteStore((s) => s.trashedNotes.length);

  useEffect(() => {
    const t = setTimeout(() => void useFollowStore.getState().reload(), 1500);
    return () => clearTimeout(t);
  }, [noteCount, trashCount, session]);

  // "On start": runs once the person is signed in and no sync drain is running. The pure rules
  // refuse a second start, so re-running this effect is harmless.
  useEffect(() => {
    if (session && hasRows && !syncBusy) void useFollowStore.getState().check("start");
  }, [session, hasRows, syncBusy]);

  useEffect(() => {
    const onFocus = () => void useFollowStore.getState().check("focus");
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    if (!dialogRootId) return;
    const id = setInterval(() => void useFollowStore.getState().check("tick"), TICK_POLL_MS);
    return () => clearInterval(id);
  }, [dialogRootId]);

  if (!dialogRootId) return null;
  return createPortal(<UpdatesDialog rootId={dialogRootId} onClose={() => useFollowStore.getState().closeDialog()} />, document.body);
}
