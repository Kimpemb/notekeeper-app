// src/features/sharing/lib/shareTeamsRunLive.ts
//
// M9-E: LIVE. After the first share is created, adds the ticked teams to it. Never throws. Never
// import this file from a test.

import { attachRoot } from "@/features/sharing/lib/teamsLive";
import { attachAll, teamFailureLines, type TeamPick } from "@/features/sharing/lib/shareTeamsRun";

/** What runScreen needs to word the result: the teams reached, and a line per team that failed. */
export interface TeamScreenOpts {
  teamNames?: string[];
  teamFailures?: string[];
}

export async function shareWithPickedTeams(rootCopyId: string, picked: readonly TeamPick[]): Promise<TeamScreenOpts> {
  if (picked.length === 0) return {};
  const run = await attachAll(picked, (teamId) => attachRoot(teamId, rootCopyId));
  return { teamNames: run.attached, teamFailures: teamFailureLines(run.failed) };
}
