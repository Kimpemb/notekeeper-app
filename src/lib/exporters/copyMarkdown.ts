// src/lib/exporters/copyMarkdown.ts
//
// "Copy as Markdown" actions: the note itself, and its sub-page tree. Both put text on the
// clipboard and flash a short confirmation. Used by the note actions menu, the command
// palette and the Outline panel.

import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { prosemirrorToMarkdown } from "@/lib/exporters/markdown";
import { buildSubPageTree, buildVaultTree, countDescendants, subPageTreeToMarkdown } from "@/lib/exporters/subPageTree";
import { compareBySortOrder } from "@/lib/noteSort";
import { flashNotice } from "@/lib/flashNotice";

async function writeClipboard(text: string, okMessage: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    flashNotice(okMessage);
    return true;
  } catch (err) {
    console.error("[copy] clipboard write failed:", err);
    flashNotice("Could not copy");
    return false;
  }
}

/** The note the user means: the one passed in, else the open note of the active pane. */
function resolveNoteId(noteId?: string): string | null {
  if (noteId) return noteId;
  const ui = useUIStore.getState();
  return ui.paneActiveNoteId(ui.activePaneId) ?? useNoteStore.getState().activeNoteId;
}

/** This page only (no sub-page contents), same conversion as Export → Markdown. */
export async function copyNoteAsMarkdown(noteId?: string): Promise<boolean> {
  const id = resolveNoteId(noteId);
  const target = id ? useNoteStore.getState().notes.find((n) => n.id === id) : null;
  if (!target) return false;
  // Use the live editor when the note is open, so an edit still inside the autosave delay is included.
  const liveEditor = useUIStore.getState().getEditorForNote(target.id);
  const content = liveEditor && !liveEditor.isDestroyed
    ? JSON.stringify(liveEditor.getJSON())
    : (target.content ?? "");
  const md = prosemirrorToMarkdown(target.title, content, target.tags, target.frontmatter);
  return writeClipboard(md, "Copied as Markdown");
}

/** The note's sub-pages as a nested markdown list, titles only. */
export async function copySubPageTree(noteId?: string): Promise<boolean> {
  const id = resolveNoteId(noteId);
  if (!id) return false;
  const tree = buildSubPageTree(useNoteStore.getState().notes, id);
  if (!tree || countDescendants(tree) === 0) {
    flashNotice("No sub-pages to copy");
    return false;
  }
  return writeClipboard(subPageTreeToMarkdown(tree), "Sub-page tree copied");
}

/**
 * Every note in the vault as a file-style tree, in the order the sidebar shows it (pinned
 * first, then the sidebar's sort). Notepads and trashed notes are left out.
 */
export async function copyVaultTree(): Promise<boolean> {
  const { notes, pinnedIds } = useNoteStore.getState();
  const { sidebarSortOrder } = useUIStore.getState();
  const { root, count } = buildVaultTree(notes, {
    compare: compareBySortOrder(sidebarSortOrder),
    exclude: (n) => n.source_type === "notepad",
    pinnedIds,
  });
  if (count === 0) {
    flashNotice("No notes to copy");
    return false;
  }
  const label = `${count.toLocaleString("en-US")} ${count === 1 ? "note" : "notes"}`;
  return writeClipboard(subPageTreeToMarkdown(root), `Vault tree copied (${label})`);
}
