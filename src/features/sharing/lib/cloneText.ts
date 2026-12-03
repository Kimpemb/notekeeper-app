// src/features/sharing/lib/cloneText.ts
//
// M7: PURE wording for the Clone button and dialog.

export const CLONE_BUTTON = "Clone";
export const CLONE_DIALOG_TITLE = "Clone to my vault";
export const CLONE_PREPARING = "Preparing...";
export const CLONE_CLONING = "Cloning...";
export const CLONE_CONFIRM = "Clone";
export const CLONE_CANCEL = "Cancel";
export const CLONE_CLOSE = "Close";
export const CLONE_OPEN = "Open";
export const CLONE_UNTRACKED =
  "No upstream tracking: you already have notes with the same internal ids, so this clone will not follow later changes by the author.";
export const CLONE_CHANGED = "The share changed while preparing. Refresh Shared with me and try again.";
export const CLONE_TOO_BIG = "This is more than 1,000 notes. Clone a smaller part.";
export const CLONE_BAD_CONTENT = "One of these notes can't be cloned.";
export const CLONE_NO_ACCESS = "You no longer have access to this share.";
export const CLONE_FAILED =
  "Something went wrong while cloning. Any notes already created were moved to the trash.";

function notes(n: number): string {
  return n === 1 ? "1 note" : `${n.toLocaleString("en-GB")} notes`;
}

export function cloneSummary(count: number): string {
  return count === 1
    ? "This copies 1 note into your vault, at the top level."
    : `This copies this note and everything under it (${notes(count)}) into your vault, at the top level.`;
}

export function cloneIndexing(count: number): string {
  return `Your AI settings will index ${notes(count)}.`;
}

export function cloneDone(count: number): string {
  return `Cloned ${notes(count)}.`;
}
