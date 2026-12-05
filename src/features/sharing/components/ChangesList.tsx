// src/features/sharing/components/ChangesList.tsx
//
// M8.2: the PRESENTATIONAL list for the Changes screen (testable with renderToString), and a
// loading wrapper. Read-only: nothing here writes.

import { useEffect, useState } from "react";
import {
  CHANGES_NO_BASE_NOTE,
  CHANGES_READ_ONLY_LINE,
  changesSummaryLine,
  type ChangeRow,
} from "@/features/sharing/lib/changesList";
import { loadChanges, type ChangesResult } from "@/features/sharing/lib/changesLive";

const TONE: Record<ChangeRow["tone"], string> = {
  source: "text-blue-400",
  copy: "text-amber-400",
  review: "text-red-400",
  neutral: "text-idemora-text-muted",
};

export function ChangesList({ rows, anyNoBase }: { rows: readonly ChangeRow[]; anyNoBase: boolean }) {
  return (
    <div>
      <p className="text-xs text-idemora-text-muted leading-relaxed">{changesSummaryLine(rows)}</p>
      {rows.length > 0 && (
        <ul className="mt-2 space-y-2 max-h-60 overflow-y-auto pr-1">
          {rows.map((r) => (
            <li key={r.key} className="text-sm text-idemora-text-normal">
              <div className="truncate">{r.title || "Untitled"}</div>
              <div className={`text-xs ${TONE[r.tone]}`}>{r.headline}</div>
              {r.details.map((d) => (
                <div key={d} className="text-xs text-idemora-text-muted">{d}</div>
              ))}
              {r.blockLines.map((l, i) => (
                <div key={i} className="text-xs text-idemora-text-normal pl-2 border-l border-idemora-border break-words">{l}</div>
              ))}
              {r.overwritesCopyEdits && (
                <div className="text-xs text-amber-400">Publish all would overwrite the edits in the copy.</div>
              )}
            </li>
          ))}
        </ul>
      )}
      {anyNoBase && <p className="text-xs text-idemora-text-muted mt-2 leading-relaxed">{CHANGES_NO_BASE_NOTE}</p>}
      <p className="text-xs text-idemora-text-muted mt-2">{CHANGES_READ_ONLY_LINE}</p>
    </div>
  );
}

export function ChangesPanel({ sourceRootId }: { sourceRootId: string }) {
  const [res, setRes] = useState<ChangesResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    setRes(null);
    loadChanges(sourceRootId).then((r) => { if (!cancelled) setRes(r); });
    return () => { cancelled = true; };
  }, [sourceRootId]);

  if (res === null) return <p className="text-xs text-idemora-text-muted">Comparing{"\u2026"}</p>;
  if (res.kind === "error") return <p className="text-xs text-red-400 leading-relaxed">{res.text}</p>;
  if (res.kind === "none") return <p className="text-xs text-idemora-text-muted">This note has no linked share.</p>;
  return <ChangesList rows={res.rows} anyNoBase={res.anyNoBase} />;
}
