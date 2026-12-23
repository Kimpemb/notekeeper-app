// src/features/ai/components/AutoAppliedLine.tsx
//
// One-line row for a note edit the AI applied without a card:
// "Edited "X"   Undo · Versions", plus the fidelity summary and any warning
// from the rewrite check. Undo works while the gate's undo window is open.

import { useState } from "react";
import type { PendingWrite } from "@/features/ai/lib/tools/confirmationGate";
import { doneLabel, parseWriteResultNote, formatAgo } from "@/features/ai/lib/tools/autoApply";

interface Props {
  write:          PendingWrite;
  onUndo:         (id: string) => Promise<void> | void;
  onOpenVersions: (noteId: string) => void;
  showTime?:      boolean;
}

export function AutoAppliedLine({ write, onUndo, onOpenVersions, showTime = false }: Props) {
  const [undoing, setUndoing] = useState(false);

  const noteId = (write.undoData as { noteId?: string } | undefined)?.noteId;
  const { fidelity, warning } = parseWriteResultNote(write.resultNote);
  // Auto-applied edits have no timer; the gate refuses Undo if the note changed since.
  const canUndo = write.status === "executed" && !undoing;

  let label: string;
  const done = doneLabel(write.toolName, write.preview.title);
  if (write.status === "executed")       label = done;
  else if (write.status === "undone")    label = `Undone: ${done}`;
  else if (write.status === "error")     label = `Could not apply: ${write.preview.title}${write.errorMessage ? ` (${write.errorMessage})` : ""}`;
  else if (write.status === "cancelled") label = `Skipped: ${write.preview.title}`;
  else                                   label = `Applying: ${write.preview.title}\u2026`;

  async function handleUndo() {
    setUndoing(true);
    try { await onUndo(write.id); } finally { setUndoing(false); }
  }

  const btn = "text-[11px] font-medium text-violet-400 hover:text-violet-300 transition-colors";

  return (
    <div className="mx-3 mt-1 mb-1 px-3 py-2 rounded-lg border border-idemora-border bg-idemora-bg-primary">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] font-medium text-idemora-text-normal truncate">
          {label}
          {showTime && <span className="ml-2 font-normal text-idemora-text-muted">{formatAgo(write.createdAt, Date.now())}</span>}
        </span>
        <span className="shrink-0 flex items-center gap-3">
          {canUndo && <button onClick={handleUndo} className={btn}>Undo</button>}
          {noteId && write.status !== "error" && (
            <button onClick={() => onOpenVersions(noteId)} className={btn}>Versions</button>
          )}
        </span>
      </div>
      {write.status === "executed" && fidelity && (
        <p className="mt-1 text-[10px] text-idemora-text-muted">{fidelity}</p>
      )}
      {write.status === "executed" && write.undoBlocked && (
        <p className="mt-1 text-[10px] text-amber-500">{write.undoBlocked}</p>
      )}
      {write.status === "executed" && warning && (
        <p className="mt-1 text-[10px] text-amber-500">Check this: {warning}</p>
      )}
    </div>
  );
}
