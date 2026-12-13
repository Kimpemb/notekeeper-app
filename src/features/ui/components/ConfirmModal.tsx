// src/features/ui/components/ConfirmModal.tsx
//
// App-wide confirmation dialog.
//
// - Rendered in a portal on <body> so no ancestor (sidebar, tree row, graph
//   panel) can clip it, re-position it, or receive its clicks.
// - data-overlay-sentinel: tells the editor drag handle to stay hidden while
//   any dialog is open (same convention as the command palette / settings).
// - Always dismissible: Escape, the X button, Cancel, or a click on the backdrop.
// - Tall content scrolls inside the panel instead of being clipped.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface Props {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  danger = false,
  onConfirm,
  onCancel,
}: Props) {
  const cancelBtnRef  = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  // Keep the latest callbacks in refs so the key listener below is attached
  // once per open, not re-attached on every parent render.
  const onCancelRef  = useRef(onCancel);
  const onConfirmRef = useRef(onConfirm);
  onCancelRef.current  = onCancel;
  onConfirmRef.current = onConfirm;

  useEffect(() => {
    if (!open) return;

    // Safe default focus: destructive dialogs start on Cancel, so a stray
    // Enter can never delete something.
    const t = window.setTimeout(() => {
      (danger ? cancelBtnRef.current : confirmBtnRef.current)?.focus();
    }, 0);

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (e.key === "Enter") {
        // If a button has focus, let it handle Enter itself (so Enter on
        // Cancel cancels). Otherwise Enter confirms.
        const el = document.activeElement as HTMLElement | null;
        if (el && el.tagName === "BUTTON") return;
        e.preventDefault();
        e.stopPropagation();
        onConfirmRef.current();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, danger]);

  if (!open) return null;

  return createPortal(
    <div
      data-overlay-sentinel
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      // Stop every pointer event from reaching React ancestors of the call
      // site (tree rows, panels) - portal events bubble through the React tree.
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {/* Backdrop - clicking it dismisses */}
      <div
        className="absolute inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-sm"
        onClick={onCancel}
      />

      {/* Panel */}
      <div className="relative w-full max-w-sm max-h-[85vh] flex flex-col rounded-xl overflow-hidden bg-idemora-bg-primary border border-idemora-border shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-idemora-border shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {danger && (
              <div className="w-7 h-7 rounded-full bg-red-100 dark:bg-red-900/50 flex items-center justify-center shrink-0">
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                  <path d="M6.5 2v4.5M6.5 9.5h.01" stroke="#ef4444" strokeWidth="1.6" strokeLinecap="round"/>
                  <circle cx="6.5" cy="6.5" r="5.5" stroke="#ef4444" strokeWidth="1.2"/>
                </svg>
              </div>
            )}
            <h2 className="text-base font-semibold text-idemora-text-normal truncate">{title}</h2>
          </div>
          <button
            onClick={onCancel}
            aria-label="Close"
            className="w-7 h-7 flex items-center justify-center rounded-md shrink-0 text-idemora-text-muted hover:text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors duration-150"
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M1 1l11 11M12 1L1 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        {/* Body - scrolls if the message is long */}
        <div className="px-5 py-4 overflow-y-auto min-h-0">
          <p className="text-sm text-idemora-text-muted leading-relaxed whitespace-pre-wrap break-words">{message}</p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-idemora-border shrink-0">
          <button
            ref={cancelBtnRef}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-sm text-idemora-text-muted border border-idemora-border hover:text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors duration-150"
          >
            Cancel
          </button>
          <button
            ref={confirmBtnRef}
            onClick={onConfirm}
            className={`px-4 py-2 rounded-lg text-sm font-medium text-white transition-colors duration-150 ${
              danger
                ? "bg-red-500 hover:bg-red-600"
                : "bg-violet-500 hover:bg-violet-400"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
