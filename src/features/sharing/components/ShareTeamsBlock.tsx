// src/features/sharing/components/ShareTeamsBlock.tsx
//
// M9-C, redone in UI-C2: the "Teams" block of the reopened share dialog. One grouped list of every
// team I belong to, each with a switch: on = this share is attached to the team (its members can
// read the copy at once, no publish, decision D-E). Switching on attaches immediately; switching
// off asks first. An attached team I can no longer see in my own list is shown too. Its own
// component so ShareDialog stays small (Q34).

import { useEffect, useState } from "react";
import { attachRoot, detachRoot, loadTeams, type TeamsResult } from "@/features/sharing/lib/teamsLive";
import { attachedLine, detachConfirmText, detachedLine, type TeamAttachRow } from "@/features/sharing/lib/teamsCore";
import { teamRows } from "@/features/sharing/lib/shareTeamRows";
import {
  btn,
  CARD,
  CARD_ROW,
  PANEL,
  SECTION_LABEL,
  switchClass,
  switchKnob,
} from "@/features/sharing/lib/shareStyles";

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
  const [detaching, setDetaching] = useState<{ teamId: string; name: string } | null>(null);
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

  const rows = teamRows(mine && mine.ok ? mine.teams : [], teams);
  const haveNoTeams = mine !== null && mine.ok && mine.teams.length === 0 && teams.length === 0;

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
    <div className="mt-6">
      <p className={`${SECTION_LABEL} mb-2`}>Teams</p>
      {mine === null && rows.length === 0 && <p className="text-xs text-idemora-text-muted">Loading your teams&hellip;</p>}
      {rows.length > 0 && (
        <ul className={CARD}>
          {rows.map((t) => (
            <li key={t.teamId} className={CARD_ROW}>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-idemora-text-normal break-words">{t.name}</span>
                {t.countText && <span className="block text-xs text-idemora-text-muted">{t.countText}</span>}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={t.shared}
                aria-label={`${t.shared ? "Stop sharing with" : "Share with"} ${t.name}`}
                title={t.canToggle ? undefined : "Only the team owner or the person who shared it can stop this"}
                disabled={busy || disabled || !t.canToggle || detaching !== null}
                onClick={() => {
                  setError(null);
                  onNotice(null);
                  if (t.shared) setDetaching({ teamId: t.teamId, name: t.name });
                  else void attach(t.teamId, t.name);
                }}
                className={switchClass(t.shared)}
              >
                <span aria-hidden className={switchKnob(t.shared)} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {detaching && (
        <div className={`mt-3 ${PANEL}`}>
          <p className="text-sm text-idemora-text-normal leading-relaxed">{detachConfirmText(detaching.name)}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setDetaching(null)} disabled={busy} className={btn("ghost")}>
              Cancel
            </button>
            <button type="button" onClick={() => void detachConfirmed()} disabled={busy} className={btn("dangerSolid")}>
              {busy ? "Working\u2026" : "Stop sharing"}
            </button>
          </div>
        </div>
      )}

      {mine !== null && !mine.ok && <p className="mt-2 text-xs text-idemora-text-muted">{mine.text}</p>}
      {haveNoTeams && (
        <p className="text-xs text-idemora-text-muted leading-relaxed">
          You are not in any team yet. To share with several people at once, create a team under Settings, Sync.
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</p>}
    </div>
  );
}
