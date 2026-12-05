// src/features/sharing/components/ReviewChanges.tsx
//
// M8.2: the "Review changes" button and its inline panel, in their own component so
// ShareDialog.tsx grows by one line (Q34). Opening it only reads; nothing is written.

import { useState } from "react";
import { ChangesPanel } from "@/features/sharing/components/ChangesList";

export function ReviewChanges({ sourceRootId, disabled, onPublished }: { sourceRootId: string; disabled: boolean; onPublished?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        className="text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40"
      >
        {open ? "Hide changes" : "Review changes"}
      </button>
      {open && (
        <div className="mt-2 rounded-md border border-idemora-border bg-idemora-bg-secondary p-3">
          <ChangesPanel sourceRootId={sourceRootId} onPublished={onPublished} />
        </div>
      )}
    </div>
  );
}
