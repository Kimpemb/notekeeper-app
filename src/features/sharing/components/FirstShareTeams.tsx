// src/features/sharing/components/FirstShareTeams.tsx
//
// M9-E: the "Teams" tick list of the FIRST-share form. Lets the author share a note with a team
// straight away instead of adding a person first. Its own component so ShareDialog stays small
// (Q34): the dialog keeps the ticked teams and, after the share is created, adds them
// (shareTeamsRunLive). Shows nothing when the person has no team or the list cannot be loaded; the
// reopened dialog still has "Share with a team" (ShareTeamsBlock).

import { useEffect, useState } from "react";
import { loadTeams } from "@/features/sharing/lib/teamsLive";
import type { TeamView } from "@/features/sharing/lib/teamsCore";
import { togglePick, type TeamPick } from "@/features/sharing/lib/shareTeamsRun";

interface ListProps {
  teams: readonly Pick<TeamView, "id" | "name" | "countText">[];
  picked: readonly TeamPick[];
  disabled: boolean;
  onToggle: (pick: TeamPick) => void;
}

/** The list itself: no loading, so it can be rendered in a test. */
export function TeamPickList({ teams, picked, disabled, onToggle }: ListProps) {
  if (teams.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-xs font-medium text-idemora-text-muted mb-1.5">Teams</p>
      <ul className="space-y-1">
        {teams.map((t) => (
          <li key={t.id}>
            <label className="flex items-center gap-2 text-sm text-idemora-text-normal cursor-pointer">
              <input
                type="checkbox"
                checked={picked.some((p) => p.id === t.id)}
                disabled={disabled}
                onChange={() => onToggle({ id: t.id, name: t.name })}
              />
              <span className="break-all">{t.name}</span>
              <span className="shrink-0 text-xs text-idemora-text-muted">{t.countText}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Props {
  value: readonly TeamPick[];
  onChange: (next: TeamPick[]) => void;
  /** Called once the list is known: true when there is at least one team to tick. */
  onOffered: (offered: boolean) => void;
  disabled: boolean;
}

export function FirstShareTeams({ value, onChange, onOffered, disabled }: Props) {
  const [teams, setTeams] = useState<TeamView[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadTeams().then((r) => {
      if (cancelled) return;
      const list = r.ok ? r.teams : [];
      setTeams(list);
      onOffered(list.length > 0);
    });
    return () => {
      cancelled = true;
    };
  }, [onOffered]);

  return <TeamPickList teams={teams} picked={value} disabled={disabled} onToggle={(p) => onChange(togglePick(value, p))} />;
}
