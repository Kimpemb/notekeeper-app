// src/features/sharing/lib/shareActiveNote.ts
//
// UI-A2: opens the share dialog for the note that is open in the active pane (the Ctrl+Shift+D
// shortcut and the command palette's "Share note..."). It only sends the request; the Share
// button of that note's editor decides whether the note can be shared (a canvas, a notepad, a
// published copy or a note in the trash has no Share button, so nothing happens). Not a viewer
// file: it reads the tab store.

import { useUIStore } from "@/features/ui/store/useUIStore";
import { requestOpenShare } from "@/features/sharing/lib/shareOpenEvent";

export function shareActiveNote(): void {
  const ui = useUIStore.getState();
  if (ui.sharedOpen) return; // the Shared with me overlay is covering the editor
  const pane = ui.activePaneId;
  const tab =
    pane === 2
      ? ui.pane2Tabs.find((t) => t.id === ui.pane2ActiveTabId)
      : ui.tabs.find((t) => t.id === ui.activeTabId);
  if (tab?.noteId) requestOpenShare(tab.noteId, pane);
}
