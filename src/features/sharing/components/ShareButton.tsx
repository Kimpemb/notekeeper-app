// src/features/sharing/components/ShareButton.tsx
//
// UI-A: the Share icon button in the editor's top bar, between Local Graph and the bookmark. Same
// size and hover as the bookmark button. Blue when the note is shared. Opens the same share dialog
// as the sidebar's "Share..." item, and also opens when the more-actions menu asks for it.
// Hidden for notes that cannot be shared.
//
// Hover note: the theme's bg-idemora-* and text-idemora-* classes are plain CSS outside Tailwind's
// layers, so they beat hover: utilities on the same element. This button therefore uses the
// app's paired hover (black/6 on light, white/7 on dark) and a variable-based text colour.

import { memo, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Share } from "lucide-react";
import { ShareDialog } from "@/features/sharing/components/ShareDialog";
import { useShareMarkerStore } from "@/features/sharing/store/useShareMarkerStore";
import { useCanShare } from "@/features/sharing/lib/useCanShare";
import { shareButtonView } from "@/features/sharing/lib/shareButtonText";
import { OPEN_SHARE_EVENT, type OpenShareDetail } from "@/features/sharing/lib/shareOpenEvent";

const BASE =
  "shrink-0 w-7 h-7 flex items-center justify-center rounded-md transition-colors duration-150 " +
  "hover:bg-black/[0.06] dark:hover:bg-white/[0.07] ";
const PLAIN = "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)]";
const SHARED = "text-blue-600 dark:text-blue-400 hover:bg-blue-500/15 dark:hover:bg-blue-500/15";

export const ShareButton = memo(({ noteId, paneId }: { noteId: string; paneId: number }) => {
  const [open, setOpen] = useState(false);
  const canShare = useCanShare(noteId);
  const people = useShareMarkerStore((s) => s.marks.get(noteId));
  const loaded = useShareMarkerStore((s) => s.loaded);

  useEffect(() => {
    if (!loaded) void useShareMarkerStore.getState().load();
  }, [loaded]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<OpenShareDetail>).detail;
      if (d.noteId === noteId && d.paneId === paneId) setOpen(true);
    };
    window.addEventListener(OPEN_SHARE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SHARE_EVENT, onOpen);
  }, [noteId, paneId]);

  if (!canShare) return null;

  const view = shareButtonView(people);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title={`${view.title} (Ctrl+Shift+D)`}
        aria-label={view.title}
        className={BASE + (view.shared ? SHARED : PLAIN)}
      >
        <Share size={16} />
      </button>
      {open && createPortal(<ShareDialog noteId={noteId} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
});
ShareButton.displayName = "ShareButton";
