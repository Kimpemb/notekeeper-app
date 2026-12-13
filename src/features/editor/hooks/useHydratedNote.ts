// src/features/editor/hooks/useHydratedNote.ts
//
// loadNotes() fills the store without note content (an empty placeholder stands in
// for it). This returns true once the real content is in the store, fetching it if
// needed, and then stays true: later reloads are handled by the mounted editor.

import { useEffect, useState } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";

const PLACEHOLDER = '{"type":"doc","content":[]}';

export function useHydratedNote(noteId: string): boolean {
  const loadNoteContent = useNoteStore((s) => s.loadNoteContent);
  // False until loadNotes() has put the note in the store (e.g. tabs restored at boot).
  const exists = useNoteStore((s) =>
    s.notes.some((n) => n.id === noteId) || s.trashedNotes.some((n) => n.id === noteId)
  );

  const [ready, setReady] = useState(() => {
    const s = useNoteStore.getState();
    const note = s.notes.find((n) => n.id === noteId) ?? s.trashedNotes.find((n) => n.id === noteId);
    const content = note?.content;
    return !!content && content !== "null" && content !== PLACEHOLDER && !s.staleContentIds.has(noteId);
  });

  useEffect(() => {
    if (ready || !exists) return;
    let cancelled = false;
    loadNoteContent(noteId).then(
      () => { if (!cancelled) setReady(true); },
      // Stay not-ready: showing no editor is safer than showing a blank one.
      (err) => console.error("[Editor] could not load note content:", noteId, err)
    );
    return () => { cancelled = true; };
  }, [ready, exists, noteId, loadNoteContent]);

  return ready;
}
