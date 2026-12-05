// src/features/sharing/lib/shareTeamsRun.ts
//
// M9-E: PURE. Sharing a note with a team straight from the first-share form. The share has to
// exist before a team can be added to it, so the dialog creates the share first and then adds
// each ticked team. This file holds the tick list logic, that loop (the call is passed in, so it
// is testable) and the sentences for a team that could not be added. No DB, no network.

export interface TeamPick {
  id: string;
  name: string;
}

export type AttachOutcome = { ok: true } | { ok: false; text: string };

export interface TeamsRun {
  /** Names of the teams the share now reaches. */
  attached: string[];
  failed: { name: string; text: string }[];
}

/** Tick or untick a team, keeping the order the teams were ticked in. */
export function togglePick(picked: readonly TeamPick[], pick: TeamPick): TeamPick[] {
  return picked.some((p) => p.id === pick.id) ? picked.filter((p) => p.id !== pick.id) : [...picked, pick];
}

/**
 * Add each team in turn. One team failing never stops the others, and a call that throws counts
 * as a failure of that team only.
 */
export async function attachAll(
  teams: readonly TeamPick[],
  attach: (teamId: string) => Promise<AttachOutcome>
): Promise<TeamsRun> {
  const run: TeamsRun = { attached: [], failed: [] };
  for (const t of teams) {
    let r: AttachOutcome;
    try {
      r = await attach(t.id);
    } catch {
      r = { ok: false, text: "Something went wrong." };
    }
    if (r.ok) run.attached.push(t.name);
    else run.failed.push({ name: t.name, text: r.text });
  }
  return run;
}

/** One line per team that could not be added, then how to try again. Empty when none failed. */
export function teamFailureLines(failed: readonly { name: string; text: string }[]): string[] {
  if (failed.length === 0) return [];
  return [
    ...failed.map((f) => `Could not share with the team ${f.name}. ${f.text}`),
    'The note itself is shared. Open Share... on it and use "Share with a team" to try again.',
  ];
}
