// src/features/editor/components/Editor/outlineMode.ts
//
// Which view the Outline panel shows, per pane: the note's headings, or its sub-page tree.
// Kept apart from useUIStore on purpose: the panel's open/closed state (and everything that
// depends on it) stays exactly as it was.

import { create } from "zustand";
import { useUIStore } from "@/features/ui/store/useUIStore";

export type OutlineMode = "headings" | "subpages";

interface OutlineModeState {
  modes: Record<1 | 2, OutlineMode>;
  setMode: (pane: 1 | 2, mode: OutlineMode) => void;
}

export const useOutlineModeStore = create<OutlineModeState>()((set) => ({
  modes: { 1: "headings", 2: "headings" },
  setMode: (pane, mode) =>
    set((s) => (s.modes[pane] === mode ? s : { modes: { ...s.modes, [pane]: mode } })),
}));

/**
 * Ctrl+Shift+O. Closed → opens on the sub-page tree. Open on headings → switches to the tree.
 * Open on the tree → closes.
 */
export function toggleSubPageTree(pane: 1 | 2): void {
  const ui = useUIStore.getState();
  const { modes, setMode } = useOutlineModeStore.getState();
  const isOpen = ui.outlineOpen(pane);
  if (isOpen && modes[pane] === "subpages") {
    ui.closeOutline(pane);
    return;
  }
  setMode(pane, "subpages");
  if (!isOpen) ui.openOutline(pane);
}
