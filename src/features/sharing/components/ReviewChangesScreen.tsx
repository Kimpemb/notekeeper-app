// src/features/sharing/components/ReviewChangesScreen.tsx
//
// UI-C3: the Review changes screen. It replaces the body of the share dialog (a drill-down, not an
// accordion), so the dialog never grows: a back button, one summary line, Select all / none, the
// list, and a fixed footer with Publish selected. Loading and Publish selected moved here from the
// old inline panel; the publish engine call (publishSelected) is unchanged.

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { CHANGES_NO_BASE_NOTE, changesSummaryLine } from "@/features/sharing/lib/changesList";
import { loadChanges, type ChangesResult } from "@/features/sharing/lib/changesLive";
import { publishSelected } from "@/features/sharing/lib/publishSelected";
import { selectedResultLines } from "@/features/sharing/lib/publishSelectedCore";
import { btn, DIALOG_BODY, DIALOG_FOOTER, DIALOG_HEADER, INFO_BOX } from "@/features/sharing/lib/shareStyles";
import { ChangesList } from "@/features/sharing/components/ChangesList";

interface Props {
  sourceRootId: string;
  onBack: () => void;
  /** Something was published: reload the dialog's share info. */
  onPublished: () => void;
  /** Tells the dialog that Publish selected is running (Escape and Back must wait). */
  onBusy: (busy: boolean) => void;
}

export function ReviewChangesScreen({ sourceRootId, onBack, onPublished, onBusy }: Props) {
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

  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);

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
      onPublished();
    } else {
      setFailed(true);
      const mf = "mergeFailed" in out ? out.mergeFailed : 0;
      setLines(mf > 0 ? selectedResultLines({ written: 0, notWritten: 0, mergeFailed: mf }) : [out.text]);
    }
  }

  const ok = res !== null && res.kind === "ok" ? res : null;
  const pickKeys = ok ? ok.rows.filter((r) => r.selectable).map((r) => r.key) : [];
  const canPick = pickKeys.length > 0;
  const allPicked = canPick && pickKeys.every((k) => selected.has(k));

  return (
    <>
      <div className={`${DIALOG_HEADER} flex items-center gap-2`}>
        <button type="button" onClick={onBack} disabled={busy} className={`-ml-2 ${btn("ghost", "sm")}`}>
          <ChevronLeft size={14} aria-hidden className="mr-0.5" />
          Share settings
        </button>
        <p className="text-base font-semibold text-idemora-text-normal">Review changes</p>
      </div>

      <div className={DIALOG_BODY}>
        {res === null && <p className="text-xs text-idemora-text-muted">Comparing{"\u2026"}</p>}
        {res !== null && res.kind === "error" && (
          <p className="text-xs text-red-500 dark:text-red-400 leading-relaxed">{res.text}</p>
        )}
        {res !== null && res.kind === "none" && (
          <p className="text-xs text-idemora-text-muted">This note has no linked share.</p>
        )}
        {ok && (
          <>
            <div className="flex items-center justify-between gap-3 mb-3">
              <p className="min-w-0 text-sm text-idemora-text-muted leading-relaxed">{changesSummaryLine(ok.rows)}</p>
              {canPick && (
                <button
                  type="button"
                  onClick={() => setSelected(allPicked ? new Set() : new Set(pickKeys))}
                  disabled={busy}
                  className={`shrink-0 ${btn("ghost", "sm")}`}
                >
                  {allPicked ? "Select none" : "Select all"}
                </button>
              )}
            </div>
            <ChangesList
              rows={ok.rows}
              selected={selected}
              takeSource={take}
              onToggle={(k) => setSelected((s) => flip(s, k, !s.has(k)))}
              onTake={(k, v) => setTake((s) => flip(s, k, v))}
              disabled={busy}
            />
            {ok.anyNoBase && <p className={`${INFO_BOX} mt-3`}>{CHANGES_NO_BASE_NOTE}</p>}
            {canPick && (
              <p className="text-xs text-idemora-text-muted mt-3 leading-relaxed">
                The main {"\u201c"}Publish all changes{"\u201d"} button on the previous screen ignores these ticks.
              </p>
            )}
          </>
        )}
        {lines.map((l) => (
          <p key={l} className={`text-xs mt-3 ${failed ? "text-red-500 dark:text-red-400" : "text-idemora-text-normal"}`}>{l}</p>
        ))}
      </div>

      <div className={DIALOG_FOOTER}>
        {canPick && (
          <span className="mr-auto text-xs text-idemora-text-muted">{selected.size} of {pickKeys.length} selected</span>
        )}
        <button type="button" onClick={onBack} disabled={busy} className={btn("ghost", "lg")}>Back</button>
        {canPick && (
          <button type="button" onClick={() => void run()} disabled={busy || selected.size === 0} className={btn("primary", "lg")}>
            {busy ? "Publishing\u2026" : `Publish selected${selected.size > 0 ? ` (${selected.size})` : ""}`}
          </button>
        )}
      </div>
    </>
  );
}
