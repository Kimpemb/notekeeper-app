// src/features/sharing/components/ReviewChangesRow.tsx
//
// UI-C3: the "Review changes" entry in the reopened share dialog. One grouped row (title, one line
// of help, a count badge, a chevron) that opens the Review changes screen. Presentational.

import { ChevronRight } from "lucide-react";
import { reviewRowView } from "@/features/sharing/lib/shareStatusView";
import { CARD, chip, ROW_ACTION } from "@/features/sharing/lib/shareStyles";

export function ReviewChangesRow({ changed, disabled, onOpen }: { changed?: number; disabled: boolean; onOpen: () => void }) {
  const v = reviewRowView(changed);
  return (
    <div className={CARD}>
      <button type="button" onClick={onOpen} disabled={disabled} className={ROW_ACTION}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-idemora-text-normal">Review changes</span>
          <span className="block text-xs text-idemora-text-muted">{v.subtitle}</span>
        </span>
        {v.badge && <span className={chip("warn")}>{v.badge}</span>}
        <ChevronRight size={16} aria-hidden className="shrink-0 text-idemora-text-muted" />
      </button>
    </div>
  );
}
