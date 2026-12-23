// src/features/ai/components/RecentAIChanges.tsx
//
// Header button + popover listing the note edits the AI applied this session,
// newest first, each with Undo and Versions. Replaces the 60-second undo window.
// The list lives in the confirmation gate, so it lasts until the app closes;
// after a restart, version history is the way back.

import { useEffect, useMemo, useRef, useState } from "react";
import type { PendingWrite } from "@/features/ai/lib/tools/confirmationGate";
import { AutoAppliedLine } from "@/features/ai/components/AutoAppliedLine";

interface Props {
  writes:         PendingWrite[];
  onUndo:         (id: string) => Promise<void> | void;
  onOpenVersions: (noteId: string) => void;
}

const MAX_SHOWN = 30;

export function RecentAIChanges({ writes, onUndo, onOpenVersions }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const changes = useMemo(
    () => writes
      .filter((w) => w.autoApplied && (w.status === "executed" || w.status === "undone"))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_SHOWN),
    [writes]
  );
  const undoableCount = changes.filter((w) => w.status === "executed").length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  if (changes.length === 0) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Recent AI changes"
        className="h-7 px-1.5 flex items-center gap-1 rounded-md text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors duration-100"
      >
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
          <circle cx="7.5" cy="7.5" r="5.5" stroke="currentColor" strokeWidth="1.2" />
          <path d="M7.5 4.5v3.2l2 1.3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-[10px] font-medium">{undoableCount}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-8 z-50 w-[340px] max-h-[420px] overflow-y-auto rounded-lg border border-idemora-border bg-idemora-bg-primary shadow-lg py-2">
          <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-idemora-text-muted">
            Recent AI changes
          </p>
          {changes.map((w) => (
            <div key={w.id} className="-mx-0">
              <AutoAppliedLine write={w} onUndo={onUndo} onOpenVersions={onOpenVersions} showTime />
            </div>
          ))}
          <p className="px-3 pt-1 text-[10px] text-idemora-text-muted">
            Kept until the app closes. Undo is off once a note has changed since; use Versions then.
          </p>
        </div>
      )}
    </div>
  );
}
