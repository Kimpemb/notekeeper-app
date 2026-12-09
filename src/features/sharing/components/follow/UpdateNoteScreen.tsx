// src/features/sharing/components/follow/UpdateNoteScreen.tsx
//
// Tier 2 (T2.4): the slide-in screen for one changed note. READ-ONLY: it shows what the source
// changed and, where a decision will be needed, both versions side by side. Choosing and applying
// come in a later slice.

import { ChevronLeft } from "lucide-react";
import { DIALOG_BODY, DIALOG_FOOTER, DIALOG_HEADER, ICON_BTN, INFO_BOX, PANEL, SECTION_LABEL, btn } from "@/features/sharing/lib/shareStyles";
import { FIRST_CHECK_LINE, statusLabel, summaryLine } from "@/features/sharing/lib/followText";
import type { BlockChange, NoteDiff } from "@/features/sharing/lib/followView";

function Snippet({ label, text }: { label: string; text: string | null }) {
  return (
    <div className="min-w-0">
      <p className={SECTION_LABEL}>{label}</p>
      <p className="mt-1 text-sm text-idemora-text-normal whitespace-pre-wrap break-words">{text ?? "(not there)"}</p>
    </div>
  );
}

function ChangeCard({ c }: { c: BlockChange }) {
  const both = c.yours !== null && c.source !== null;
  return (
    <div className={PANEL}>
      <p className="text-xs font-medium text-idemora-text-muted mb-2">{c.label}</p>
      {c.kind === "decision" || both ? (
        <div className="grid grid-cols-2 gap-4">
          <Snippet label="Yours" text={c.yours} />
          <Snippet label="From the source" text={c.source} />
        </div>
      ) : (
        <Snippet label="From the source" text={c.source} />
      )}
    </div>
  );
}

export function UpdateNoteScreen({ diff, onBack }: { diff: NoteDiff; onBack: () => void }) {
  return (
    <>
      <div className={`${DIALOG_HEADER} flex items-center gap-2`}>
        <button type="button" onClick={onBack} aria-label="Back" className={ICON_BTN}>
          <ChevronLeft size={16} />
        </button>
        <div className="min-w-0">
          <p className="text-base font-semibold text-idemora-text-normal truncate">{diff.title}</p>
          <p className="text-xs text-idemora-text-muted">{statusLabel(diff.summary.status)} &middot; {summaryLine(diff.summary)}</p>
        </div>
      </div>
      <div className={`${DIALOG_BODY} space-y-3`}>
        {diff.noBase && <p className={INFO_BOX}>{FIRST_CHECK_LINE}</p>}
        {diff.detailLines.map((line) => (
          <p key={line} className="text-sm text-idemora-text-normal">{line}</p>
        ))}
        {diff.changes.map((c) => (
          <ChangeCard key={`${c.kind}-${c.blockId}`} c={c} />
        ))}
        {diff.changes.length === 0 && diff.detailLines.length === 0 && (
          <p className="text-sm text-idemora-text-muted">No block changes to show.</p>
        )}
      </div>
      <div className={DIALOG_FOOTER}>
        <button type="button" onClick={onBack} className={btn("secondary")}>Back</button>
      </div>
    </>
  );
}
