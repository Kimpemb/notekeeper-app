// src/features/sharing/components/follow/UpdateNoteScreen.tsx
//
// Tier 2 (T2.4): the slide-in screen for one changed note. READ-ONLY: it shows what the source
// changed and, where a decision will be needed, both versions side by side. Choosing and applying
// come in a later slice.

import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { DIALOG_BODY, DIALOG_FOOTER, DIALOG_HEADER, ICON_BTN, INFO_BOX, PANEL, SECTION_LABEL, SEGMENT_BOX, btn, segmentClass } from "@/features/sharing/lib/shareStyles";
import {
  APPLY_TO_NOTE,
  CHOICE_LABEL,
  FIRST_CHECK_LINE,
  KEEP_MINE,
  KEEP_MINE_HINT,
  CLOSE_AND_APPLY,
  STOP_FOLLOWING_NOTE,
  TAKE_SOURCE,
  TAKE_SOURCE_HINT,
  statusLabel,
  summaryLine,
} from "@/features/sharing/lib/followText";
import type { FollowChoice } from "@/features/sharing/lib/followApplyCore";
import { needsDecision, type BlockChange, type NoteDiff } from "@/features/sharing/lib/followView";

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

export function UpdateNoteScreen({
  diff,
  onBack,
  onApply,
  onStop,
  applying,
}: {
  diff: NoteDiff;
  onBack: () => void;
  onApply: (choice: FollowChoice) => void;
  /** T2.8: stop following this one note. Nothing in the note changes. */
  onStop: () => void;
  applying: boolean;
}) {
  const [choice, setChoice] = useState<FollowChoice>("keep_mine");
  const decide = needsDecision(diff);
  // The apply step never writes to a note that is open, so say so here instead of after the click.
  const isOpen = useUIStore((s) => [...s.tabs, ...s.pane2Tabs].some((t) => t.noteId === diff.noteId)) || useNoteStore((s) => s.activeNoteId === diff.noteId);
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
        {decide && (
          <div className={`${PANEL} space-y-2`}>
            <p className={SECTION_LABEL}>{CHOICE_LABEL}</p>
            <div className={SEGMENT_BOX} role="group" aria-label={CHOICE_LABEL}>
              <button type="button" aria-pressed={choice === "keep_mine"} disabled={applying} onClick={() => setChoice("keep_mine")} className={segmentClass(choice === "keep_mine")}>{KEEP_MINE}</button>
              <button type="button" aria-pressed={choice === "take_source"} disabled={applying} onClick={() => setChoice("take_source")} className={segmentClass(choice === "take_source")}>{TAKE_SOURCE}</button>
            </div>
            <p className="text-xs text-idemora-text-muted">{choice === "keep_mine" ? KEEP_MINE_HINT : TAKE_SOURCE_HINT}</p>
          </div>
        )}
      </div>
      <div className={DIALOG_FOOTER}>
        <button type="button" onClick={onStop} disabled={applying} className={`${btn("ghost", "sm")} mr-auto`}>{STOP_FOLLOWING_NOTE}</button>
        <button type="button" onClick={onBack} disabled={applying} className={btn("secondary")}>Back</button>
        {decide && (
          <button type="button" disabled={applying} onClick={() => onApply(choice)} className={btn("primary")}>
            {applying ? "Updating\u2026" : isOpen ? CLOSE_AND_APPLY : APPLY_TO_NOTE}
          </button>
        )}
      </div>
    </>
  );
}
