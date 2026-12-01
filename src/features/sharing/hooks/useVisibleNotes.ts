// src/features/sharing/hooks/useVisibleNotes.ts
//
// M4.5c: the note list from the store, without published copies. For suggestion and picker
// lists. Do not use it for the sidebar tree or for looking up a note by id.

import { useEffect, useMemo } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";
import { withoutCopies } from "@/features/sharing/lib/copyFilter";
import type { Note } from "@/types";

export function useVisibleNotes(): Note[] {
  const notes = useNoteStore((s) => s.notes);
  const ids = useCopyIdStore((s) => s.ids);
  const loaded = useCopyIdStore((s) => s.loaded);

  useEffect(() => {
    if (!loaded) void useCopyIdStore.getState().load();
  }, [loaded]);

  return useMemo(() => withoutCopies(notes, ids), [notes, ids]);
}

/** Same list for code outside React (read at call time). */
export function getVisibleNotes(): Note[] {
  return withoutCopies(useNoteStore.getState().notes, useCopyIdStore.getState().ids);
}
