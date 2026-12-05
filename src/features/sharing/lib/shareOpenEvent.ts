// src/features/sharing/lib/shareOpenEvent.ts
//
// UI-A: lets the "Share..." row in the editor's more-actions menu open the share dialog that
// the Share button of the same editor pane owns. The pane id keeps a split view from opening
// two dialogs when both panes show the same note.

export const OPEN_SHARE_EVENT = "idemora:open-share";

export interface OpenShareDetail {
  noteId: string;
  paneId: number;
}

export function requestOpenShare(noteId: string, paneId: number): void {
  window.dispatchEvent(new CustomEvent<OpenShareDetail>(OPEN_SHARE_EVENT, { detail: { noteId, paneId } }));
}
