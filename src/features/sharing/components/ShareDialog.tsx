// src/features/sharing/components/ShareDialog.tsx
//
// M5 slice 5.3: the share dialog shell. Opens from the sidebar menu ("Share..."), checks the
// two things that can block sharing before any form (signed in, vault gate open) and shows
// the blocked sentence from shareDialogText. The sharing form itself (people, preview, Share)
// arrives in slice 5.4; until then the ready state only says what sharing will do.

import { useEffect, useRef, useState } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { BLOCKED_TEXT } from "@/features/sharing/lib/shareDialogText";
import { dialogGate, type GateState } from "@/features/sharing/lib/shareEligibility";

interface Props {
  noteId: string;
  onClose: () => void;
}

export function ShareDialog({ noteId, onClose }: Props) {
  const title = useNoteStore((s) => s.notes.find((n) => n.id === noteId)?.title ?? "Untitled");
  const signedIn = useSyncStore((s) => s.session !== null);
  const [gate, setGate] = useState<GateState>("checking");
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    let cancelled = false;
    isVaultGateOpen()
      .then((open) => { if (!cancelled) setGate(open ? "open" : "paused"); })
      .catch(() => { if (!cancelled) setGate("paused"); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const state = dialogGate({ signedIn, gate });

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current) onClose(); }}
    >
      <div
        className="w-[440px] rounded-lg bg-idemora-bg-primary border border-idemora-border shadow-2xl overflow-hidden select-text"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 pt-6 pb-4">
          <p className="text-base font-medium text-idemora-text-normal mb-2 break-words">
            Share &ldquo;{title}&rdquo;
          </p>
          {state.kind === "checking" && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">Checking sync&hellip;</p>
          )}
          {state.kind === "blocked" && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">{BLOCKED_TEXT[state.blocked]}</p>
          )}
          {state.kind === "ready" && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">
              This note and everything under it. Readers get a read-only copy. Your own note stays yours.
            </p>
          )}
        </div>
        <div className="flex justify-end px-6 pb-6">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal transition-colors duration-150"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
