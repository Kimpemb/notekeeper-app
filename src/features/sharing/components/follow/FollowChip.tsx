// src/features/sharing/components/follow/FollowChip.tsx
//
// Tier 2 (T2.3): the chip in the editor's top bar of a clone's top note. "From @amy · 3 updates"
// opens the Updates dialog. A clone with no tracking shows a plain, non-clickable "Cloned from
// @amy". Renders nothing for any other note. The hover text carries "Published ..." (display
// only) and "Checked ...". Same pill look as the Local Graph button; text colours via variables
// because the theme classes beat hover: utilities on the same element.

import { memo } from "react";
import { useFollowStore } from "@/features/sharing/store/useFollowStore";
import { checkedAgo, chipText, chipTooltip, publishedAgo } from "@/features/sharing/lib/followText";

const BASE =
  "shrink-[4] min-w-[56px] whitespace-nowrap max-w-[200px] flex items-center gap-1.5 px-2.5 h-7 rounded-full text-xs font-medium border border-idemora-border transition-colors duration-150 ";
const QUIET = "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)] hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";
const UPDATES = "text-blue-600 dark:text-blue-400 hover:bg-blue-500/15 dark:hover:bg-blue-500/15";
const PAUSED = "text-amber-700 dark:text-amber-400 hover:bg-amber-500/15 dark:hover:bg-amber-500/15";

export const FollowChip = memo(({ noteId }: { noteId: string }) => {
  const view = useFollowStore((s) => s.views.get(noteId));
  const untracked = useFollowStore((s) => s.untracked.get(noteId));
  const ownerId = view?.ownerId ?? untracked?.ownerId ?? null;
  const handle = useFollowStore((s) => (ownerId ? (s.handles[ownerId] ?? null) : null));

  if (view) {
    const now = Date.now();
    const tip = chipTooltip(publishedAgo(now, view.publishedAt), checkedAgo(now, view.lastCheckedAt));
    const tone = view.state === "updates" ? UPDATES : view.state === "paused" ? PAUSED : QUIET;
    return (
      <button
        type="button"
        onClick={() => useFollowStore.getState().openDialog(noteId)}
        title={tip}
        aria-label={chipText(handle, view.state, view.updates)}
        className={BASE + tone}
      >
        {view.state === "updates" && <span aria-hidden className="shrink-0 w-1.5 h-1.5 rounded-full bg-blue-500" />}
        <span className="truncate">{chipText(handle, view.state, view.updates)}</span>
      </button>
    );
  }

  if (untracked) {
    return (
      <span
        title="This clone does not follow later changes by the author."
        className={BASE + "text-[color:var(--idemora-text-faint)] cursor-default"}
      >
        <span className="truncate">{chipText(handle, "untracked")}</span>
      </span>
    );
  }
  return null;
});
FollowChip.displayName = "FollowChip";
