// src/features/sharing/components/PreviewExtrasView.tsx
//
// M10: the secrets warning, the link and placeholder lines, and the collapsible list of what is
// copied and skipped. Presentational; its own component so ShareDialog.tsx grows by two lines (Q34).

import {
  extraLines,
  secretsWarning,
  SKIP_REASON_LABEL,
  type PreviewExtras,
} from "@/features/sharing/lib/previewExtras";
import { WARNING_BOX } from "@/features/sharing/lib/shareStyles";

export function PreviewExtrasView({ extras }: { extras?: PreviewExtras }) {
  if (!extras) return null;
  const warning = secretsWarning(extras.secretNotes);
  const lines = extraLines(extras);
  return (
    <div className="mt-2 space-y-1">
      {warning && <p role="alert" className={`${WARNING_BOX} mb-1`}>{warning}</p>}
      {lines.map((line) => (
        <p key={line} className="text-xs text-idemora-text-muted leading-relaxed">{line}</p>
      ))}
      <details className="text-xs text-idemora-text-muted">
        <summary className="cursor-pointer select-none hover:text-[color:var(--idemora-text-normal)]">See the notes</summary>
        <div className="mt-1.5 max-h-40 overflow-y-auto space-y-0.5">
          {extras.copied.map((t, i) => (
            <p key={`c${i}`} className="truncate">Copied: {t}</p>
          ))}
          {extras.skipped.map((s, i) => (
            <p key={`s${i}`} className="truncate">Skipped: {s.title} ({s.direct ? SKIP_REASON_LABEL[s.reason] : "below a skipped note"})</p>
          ))}
        </div>
      </details>
    </div>
  );
}
