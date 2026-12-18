// src/features/ui/lib/openInActivePane.ts
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useNoteStore } from "@/features/notes/store/useNoteStore";

/** The pane the click came from: pane 2 only while the split is open and focused there. */
export function currentPane(): 1 | 2 {
  const ui = useUIStore.getState();
  return ui.splitOpen && ui.activePaneId === 2 ? 2 : 1;
}

/** Plain click: navigate the current tab of the pane the click happened in. */
export function navigateInCurrentPane(noteId: string, pane: 1 | 2 = currentPane()): void {
  const ui = useUIStore.getState();
  if (pane === 2) {
    ui.replacePane2Tab(noteId);
    return;
  }
  useNoteStore.getState().setActiveNote(noteId);
  ui.replaceTab(noteId);
}

/** Ctrl/Cmd+click: new tab next to the current one, in the same pane. */
export function openNextToInCurrentPane(noteId: string, pane: 1 | 2 = currentPane()): void {
  const ui = useUIStore.getState();
  ui.openTabNextTo(noteId, { pane, sourceNoteId: ui.paneActiveNoteId(pane) });
}