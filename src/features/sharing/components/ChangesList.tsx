// src/features/sharing/components/ChangesList.tsx
//
// M8.2/8.3: the PRESENTATIONAL list for the Changes screen (testable with renderToString), and a
// loading wrapper. The list itself writes nothing; the wrapper's Publish selected button calls
// publishSelected (8.3).

import { useEffect, useState } from "react";
import {
  CHANGES_NO_BASE_NOTE,
  CHANGES_READ_ONLY_LINE,
  changesSummaryLine,
  type ChangeRow,
} from "@/features/sharing/lib/changesList";
import { loadChanges, type ChangesResult } from "@/features/sharing/lib/changesLive";
import { publishSelected } from "@/features/sharing/lib/publishSelected";
import { selectedResultLines } from "@/features/sharing/lib/publishSelectedCore";

const TONE: Record<ChangeRow["tone"], string> = {
  source: "text-blue-400",
  copy: "text-amber-400",
  review: "text-red-400",
  neutral: "text-idemora-text-muted",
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

export function ChangesList({ rows, anyNoBase, selected, takeSource, onToggle, onTake, disabled }: { rows: readonly ChangeRow[]; anyNoBase: boolean } & PickProps) {
  return (
    <div>
      <p className="text-xs text-idemora-text-muted leading-relaxed">{changesSummaryLine(rows)}</p>
      {rows.length > 0 && (
        <ul className="mt-2 space-y-2 max-h-60 overflow-y-auto pr-1">
          {rows.map((r) => (
            <li key={r.key} className="text-sm text-idemora-text-normal">
              <div className="flex items-center gap-2">
                {onToggle && r.selectable && (
                  <input
                    type="checkbox"
                    checked={selected?.has(r.key) ?? false}
                    onChange={() => onToggle(r.key)}
                    disabled={disabled}
                    aria-label={`Publish ${r.title || "Untitled"}`}
                  />
                )}
                <span className="truncate">{r.title || "Untitled"}</span>
              </div>
              <div className={`text-xs ${TONE[r.tone]}`}>{r.headline}</div>
              {r.details.map((d) => (
                <div key={d} className="text-xs text-idemora-text-muted">{d}</div>
              ))}
              {r.blockLines.map((l, i) => (
                <div key={i} className="text-xs text-idemora-text-normal pl-2 border-l border-idemora-border break-words">{l}</div>
              ))}
              {onTake && r.needsReview && (selected?.has(r.key) ?? false) && (
                <div className="text-xs text-idemora-text-muted mt-1">
                  Blocks changed on both sides or removed:{" "}
                  <button
                    onClick={() => onTake(r.key, false)}
                    disabled={disabled}
                    className={(takeSource?.has(r.key) ?? false) ? "underline" : "font-medium text-idemora-text-normal"}
                  >
                    keep the copy{"\u2019"}s version
                  </button>
                  {" \u00b7 "}
                  <button
                    onClick={() => onTake(r.key, true)}
                    disabled={disabled}
                    className={(takeSource?.has(r.key) ?? false) ? "font-medium text-idemora-text-normal" : "underline"}
                  >
                    take the source{"\u2019"}s version
                  </button>
                </div>
              )}
              {r.overwritesCopyEdits && !(onToggle && r.selectable) && (
                <div className="text-xs text-amber-400">Publish all would overwrite the edits in the copy.</div>
              )}
            </li>
          ))}
        </ul>
      )}
      {anyNoBase && <p className="text-xs text-idemora-text-muted mt-2 leading-relaxed">{CHANGES_NO_BASE_NOTE}</p>}
      {!onToggle && <p className="text-xs text-idemora-text-muted mt-2">{CHANGES_READ_ONLY_LINE}</p>}
    </div>
  );
}

export function ChangesPanel({ sourceRootId, onPublished }: { sourceRootId: string; onPublished?: () => void }) {
  const [res, setRes] = useState<ChangesResult | null>(null);
  const [nonce, setNonce] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [take, setTake] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRes(null);
    loadChanges(sourceRootId).then((r) => { if (!cancelled) setRes(r); });
    return () => { cancelled = true; };
  }, [sourceRootId, nonce]);

  const flip = (set: Set<string>, key: string, on: boolean): Set<string> => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  };

  async function run() {
    if (busy || selected.size === 0) return;
    setBusy(true);
    setLines([]);
    const out = await publishSelected(
      sourceRootId,
      [...selected].map((sourceId) => ({ sourceId, takeSource: take.has(sourceId) }))
    );
    setBusy(false);
    if (out.ok) {
      setFailed(false);
      setLines([
        ...selectedResultLines({ written: out.written, notWritten: out.notWritten, mergeFailed: 0 }),
        ...(out.mirrorSynced ? [] : ["The list of published notes could not be updated online. Publish again to retry."]),
      ]);
      setSelected(new Set());
      setTake(new Set());
      setNonce((n) => n + 1);
      onPublished?.();
    } else {
      setFailed(true);
      const mf = "mergeFailed" in out ? out.mergeFailed : 0;
      setLines(mf > 0 ? selectedResultLines({ written: 0, notWritten: 0, mergeFailed: mf }) : [out.text]);
    }
  }

  const resultLines = lines.map((l) => (
    <p key={l} className={`text-xs mt-2 ${failed ? "text-red-400" : "text-idemora-text-normal"}`}>{l}</p>
  ));
  if (res === null) {
    return (
      <div>
        <p className="text-xs text-idemora-text-muted">Comparing{"\u2026"}</p>
        {resultLines}
      </div>
    );
  }
  if (res.kind === "error") return <p className="text-xs text-red-400 leading-relaxed">{res.text}</p>;
  if (res.kind === "none") return <p className="text-xs text-idemora-text-muted">This note has no linked share.</p>;
  const canPick = res.rows.some((r) => r.selectable);
  return (
    <div>
      <ChangesList
        rows={res.rows}
        anyNoBase={res.anyNoBase}
        selected={selected}
        takeSource={take}
        onToggle={(k) => setSelected((s) => flip(s, k, !s.has(k)))}
        onTake={(k, v) => setTake((s) => flip(s, k, v))}
        disabled={busy}
      />
      {resultLines}
      {canPick && (
        <p className="text-xs text-idemora-text-muted mt-2 leading-relaxed">
          The main {"\u201c"}Publish all changes{"\u201d"} button ignores these ticks.
        </p>
      )}
      {canPick && (
        <button
          onClick={() => void run()}
          disabled={busy || selected.size === 0}
          className="mt-3 px-3 py-1.5 rounded-md text-sm text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600"
        >
          {busy ? "Publishing\u2026" : `Publish selected${selected.size > 0 ? ` (${selected.size})` : ""}`}
        </button>
      )}
    </div>
  );
}
