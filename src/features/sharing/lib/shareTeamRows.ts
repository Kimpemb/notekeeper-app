// src/features/sharing/lib/shareTeamRows.ts
//
// UI-C2: PURE. The rows of the share dialog's Teams list: every team I belong to, each with
// whether this share is attached to it, plus any attached team I can no longer see in my own
// list (I was removed from it). One list instead of an "attached" list and a picker.

import type { TeamAttachRow, TeamView } from "@/features/sharing/lib/teamsCore";

export interface TeamRowView {
  teamId: string;
  name: string;
  /** "3 people", or null when the member count is not visible to me. */
  countText: string | null;
  /** This share is attached to the team. */
  shared: boolean;
  /** The switch can be used: any unattached team, or an attached team I may detach. */
  canToggle: boolean;
}

export function teamRows(mine: readonly TeamView[], attached: readonly TeamAttachRow[]): TeamRowView[] {
  const byId = new Map(attached.map((a) => [a.teamId, a]));
  const rows: TeamRowView[] = mine.map((t) => {
    const a = byId.get(t.id);
    return { teamId: t.id, name: t.name, countText: t.countText, shared: !!a, canToggle: !a || a.canDetach };
  });
  const known = new Set(mine.map((t) => t.id));
  for (const a of attached) {
    if (known.has(a.teamId)) continue;
    const n = a.memberCount;
    rows.push({
      teamId: a.teamId,
      name: a.name,
      countText: n === null ? null : `${n} ${n === 1 ? "person" : "people"}`,
      shared: true,
      canToggle: a.canDetach,
    });
  }
  return rows;
}
