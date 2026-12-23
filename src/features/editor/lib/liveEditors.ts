// Mounted editors by note id, so a write made outside the editor (the AI) can
// coordinate with them. Pure bookkeeping: no React, DB or store imports.

export interface LiveEditor {
  setLocked(locked: boolean): void;
  /** Saves unsaved typing. Rejects if the save fails. */
  flush(): Promise<void>;
  /** Replaces what the editor shows with stored content, even if it has focus. */
  reload(content: string): void;
}

const editors = new Map<string, Set<LiveEditor>>();

export function addLiveEditor(noteId: string, editor: LiveEditor): () => void {
  let set = editors.get(noteId);
  if (!set) editors.set(noteId, (set = new Set()));
  set.add(editor);
  return () => {
    set.delete(editor);
    if (set.size === 0 && editors.get(noteId) === set) editors.delete(noteId);
  };
}

export function liveEditorsFor(noteId: string): LiveEditor[] {
  return [...(editors.get(noteId) ?? [])];
}
