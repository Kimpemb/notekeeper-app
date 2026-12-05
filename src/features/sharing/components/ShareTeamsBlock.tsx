// src/features/sharing/components/ShareTeamsBlock.tsx
//
// M9-C: the "Teams" block of the reopened share dialog. Lists the teams this share is attached
// to (with Stop sharing with team when the person may), and lets the owner attach one of their own teams. Built as
// its own component so ShareDialog stays small (Q34): the dialog passes the rows it already loaded
// (info.teams) and a callback to reload them. Attaching gives the team's members read access at
// once, with no publish (same as adding a person, decision D-E).

import { useEffect, useState } from "react";
import { attachRoot, detachRoot, loadTeams, type TeamsResult } from "@/features/sharing/lib/teamsLive";
import {
  attachedLine,
  detachConfirmText,
  detachedLine,
  teamsAvailableToAttach,
  type TeamAttachRow,
} from "@/features/sharing/lib/teamsCore";

interface Props {
  rootCopyId: string;
  teams: readonly TeamAttachRow[];
  /** True while the dialog is busy with something else (removing a person, ending the share). */
  disabled: boolean;
  /** Reload the dialog's share info after a change. */
  onChanged: () => Promise<void>;
  onNotice: (text: string | null) => void;
}

export function ShareTeamsBlock({ rootCopyId, teams, disabled, onChanged, onNotice }: Props) {
  const [mine, setMine] = useState<TeamsResult | null>(null);
  const [picking, setPicking] = useState(false);
  const [detaching, setDetaching] = useState<TeamAttachRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadTeams().then((r) => {
      if (!cancelled) setMine(r);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const available = mine && mine.ok ? teamsAvailableToAttach(mine.teams, teams) : [];
  const haveNoTeams = mine !== null && mine.ok && mine.teams.length === 0;

  async function attach(teamId: string, name: string) {
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    onNotice(null);
    const r = await attachRoot(teamId, rootCopyId);
    if (!r.ok) {
      setBusy(false);
      setError(r.text);
      return;
    }
    onNotice(attachedLine(name));
    setPicking(false);
    await onChanged();
    setBusy(false);
  }

  async function detachConfirmed() {
    if (!detaching || busy || disabled) return;
    const row = detaching;
    setBusy(true);
    setError(null);
    onNotice(null);
    const r = await detachRoot(row.teamId, rootCopyId);
    setDetaching(null);
    if (!r.ok) {
      setBusy(false);
      setError(r.text);
      return;
    }
    onNotice(detachedLine(row.name));
    await onChanged();
    setBusy(false);
  }

  return (
    <div className="mt-4">
      <p className="text-xs font-medium text-idemora-text-muted mb-1.5">Teams</p>
      {teams.length === 0 ? (
        <p className="text-xs text-idemora-text-muted">Not shared with any team.</p>
      ) : (
        <ul className="space-y-1">
          {teams.map((t) => (
            <li key={t.teamId} className="flex items-center justify-between text-sm text-idemora-text-normal">
              <span className="break-all">{t.label}</span>
              {t.canDetach && (
                <button
                  onClick={() => {
                    setDetaching(t);
                    setError(null);
                    onNotice(null);
                  }}
                  disabled={busy || disabled}
                  aria-label={`Stop sharing with ${t.name}`}
                  className="ml-3 shrink-0 text-xs text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
                >
                  Stop sharing with team
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {detaching && (
        <div className="mt-3 rounded-md border border-idemora-border bg-idemora-bg-secondary p-3">
          <p className="text-sm text-idemora-text-normal leading-relaxed">{detachConfirmText(detaching.name)}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button
              onClick={() => setDetaching(null)}
              disabled={busy}
              className="px-3 py-1.5 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={() => void detachConfirmed()}
              disabled={busy}
              className="px-3 py-1.5 rounded-md text-sm text-white bg-red-600 hover:bg-red-500 disabled:opacity-40"
            >
              {busy ? "Working\u2026" : "Stop sharing"}
            </button>
          </div>
        </div>
      )}

      {!detaching && !picking && available.length > 0 && (
        <button
          onClick={() => {
            setPicking(true);
            setError(null);
            onNotice(null);
          }}
          disabled={busy || disabled}
          className="mt-3 text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40"
        >
          Share with a team
        </button>
      )}
      {!detaching && picking && (
        <div className="mt-3">
          <ul className="space-y-1">
            {available.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => void attach(t.id, t.name)}
                  disabled={busy || disabled}
                  className="w-full flex items-center justify-between rounded-md border border-idemora-border bg-idemora-bg-secondary px-3 py-2 text-sm text-idemora-text-normal hover:border-blue-500/40 disabled:opacity-40"
                >
                  <span className="break-all text-left">{t.name}</span>
                  <span className="ml-3 shrink-0 text-xs text-idemora-text-muted">{t.countText}</span>
                </button>
              </li>
            ))}
          </ul>
          <button
            onClick={() => setPicking(false)}
            className="mt-1.5 text-xs text-idemora-text-muted hover:text-idemora-text-normal"
          >
            Cancel
          </button>
        </div>
      )}

      {mine !== null && !mine.ok && <p className="mt-2 text-xs text-idemora-text-muted">{mine.text}</p>}
      {haveNoTeams && teams.length === 0 && (
        <p className="mt-2 text-xs text-idemora-text-muted">
          To share with several people at once, create a team under Settings, Sync.
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
    </div>
  );
}
