// src/features/sharing/components/ChangesList.tsx
//
// M8.2/8.3, redone in UI-C3: the PRESENTATIONAL list of the Review changes screen (testable with
// renderToString). One grouped row per note: a tick box, the title, a status chip, plain detail
// lines, and the block snippets behind a "Show changes" toggle. The list writes nothing; the
// screen around it (ReviewChangesScreen) owns loading and Publish selected.

import {
  CHANGES_READ_ONLY_LINE,
  NO_BASE_LINE,
  type ChangeRow,
} from "@/features/sharing/lib/changesList";
import { CARD, chip, ROW_HOVER, SEGMENT_BOX, segmentClass, type ChipTone } from "@/features/sharing/lib/shareStyles";

const TONE_CHIP: Record<ChangeRow["tone"], ChipTone> = {
  source: "info",
  copy: "warn",
  review: "danger",
  neutral: "neutral",
};

interface PickProps {
  /** Source ids ticked for Publish selected. Omit onToggle for a plain read-only list. */
  selected?: ReadonlySet<string>;
  /** Source ids whose blocks needing a decision take the source's version. */
  takeSource?: ReadonlySet<string>;
  onToggle?: (key: string) => void;
  onTake?: (key: string, take: boolean) => void;
  disabled?: boolean;
}

export function ChangesList({ rows, selected, takeSource, onToggle, onTake, disabled }: { rows: readonly ChangeRow[] } & PickProps) {
  if (rows.length === 0) return null;
  return (
    <div>
      <ul className={CARD}>
        {rows.map((r) => {
          const pickable = !!onToggle && r.selectable;
          const isSel = selected?.has(r.key) ?? false;
          const takes = takeSource?.has(r.key) ?? false;
          const name = r.title || "Untitled";
          const details = r.details.filter((d) => d !== NO_BASE_LINE);
          return (
            <li key={r.key} className={`px-3 py-2.5 ${pickable ? ROW_HOVER : ""}`}>
              <label className={`flex items-start gap-3 ${pickable ? "cursor-pointer" : ""}`}>
                {pickable ? (
                  <input
                    type="checkbox"
                    checked={isSel}
                    onChange={() => onToggle?.(r.key)}
                    disabled={disabled}
                    aria-label={`Publish ${name}`}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-blue-500"
                  />
                ) : (
                  <span aria-hidden className="h-4 w-4 shrink-0" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-idemora-text-normal break-words">{name}</span>
                    <span className={chip(TONE_CHIP[r.tone])}>{r.headline}</span>
                  </span>
                  {details.map((d) => (
                    <span key={d} className="block text-xs text-idemora-text-muted">{d}</span>
                  ))}
                </span>
              </label>
              <div className="pl-7">
                {r.blockLines.length > 0 && (
                  <details className="mt-1 text-xs text-idemora-text-muted">
                    <summary className="cursor-pointer select-none hover:text-[color:var(--idemora-text-normal)]">
                      Show changes ({r.blockLines.length})
                    </summary>
                    <div className="mt-1.5 space-y-1.5">
                      {r.blockLines.map((l, i) => (
                        <div key={i} className="pl-2 border-l border-idemora-border text-idemora-text-normal break-words">{l}</div>
                      ))}
                    </div>
                  </details>
                )}
                {onTake && r.needsReview && isSel && (
                  <div className="mt-2">
                    <p className="text-xs text-idemora-text-muted mb-1">Blocks changed on both sides or removed:</p>
                    <div role="group" aria-label={`Which version of ${name}`} className={SEGMENT_BOX}>
                      <button type="button" onClick={() => onTake(r.key, false)} disabled={disabled} aria-pressed={!takes} className={segmentClass(!takes)}>
                        Keep the copy{"\u2019"}s version
                      </button>
                      <button type="button" onClick={() => onTake(r.key, true)} disabled={disabled} aria-pressed={takes} className={segmentClass(takes)}>
                        Take the source{"\u2019"}s version
                      </button>
                    </div>
                  </div>
                )}
                {r.overwritesCopyEdits && !pickable && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Publish all would overwrite the edits in the copy.</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!onToggle && <p className="text-xs text-idemora-text-muted mt-2">{CHANGES_READ_ONLY_LINE}</p>}
    </div>
  );
}
