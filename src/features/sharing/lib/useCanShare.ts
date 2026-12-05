// src/features/sharing/lib/useCanShare.ts
//
// UI-A: whether to offer Share for a note (same rule as the sidebar: a normal text note that is
// not a canvas, not a published copy and not in the trash).

import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";
import { canOfferShare } from "@/features/sharing/lib/shareEligibility";

export function useCanShare(noteId: string): boolean {
  const note = useNoteStore((s) => s.notes.find((n) => n.id === noteId));
  const isCopy = useCopyIdStore((s) => s.ids.has(noteId));
  return canOfferShare({
    sourceType: note?.source_type,
    isCanvas: note?.is_canvas,
    isCopy,
    deleted: note?.deleted_at != null,
  });
}
