// src/features/sharing/lib/sharedVia.ts
//
// M9-D: PURE. Works out how each share reached the reader: through which teams, and whether the
// reader was also given the note directly. No DB, no network (node-testable).
//
// The inputs are plain rows the reader is already allowed to read under migration F's policies:
//   - team_shared_roots: the roots attached to teams the reader belongs to
//   - teams: the names of those teams
//   - the reader's own note_shares rows (direct access)
// This only LABELS a share. Access itself is decided by the server (has_note_share), never here.

export interface TeamRootRow {
  team_id: string;
  root_id: string;
}

export interface TeamNameRow {
  id: string;
  name: string | null;
}

export interface RootVia {
  /** Names of the teams this share reaches me through, sorted, one per team. Never empty. */
  teamNames: string[];
  /** True when I was also given this share directly. */
  direct: boolean;
}

/**
 * One entry per root that is attached to at least one team whose name is known. A root reached
 * only directly has no entry. A team whose name could not be read is skipped, so a label never
 * shows a blank or an id.
 */
export function buildViaMap(input: {
  teamRoots: readonly TeamRootRow[];
  teams: readonly TeamNameRow[];
  directRootIds: ReadonlySet<string>;
}): Map<string, RootVia> {
  const nameByTeam = new Map<string, string>();
  for (const t of input.teams) {
    const name = t.name?.trim();
    if (name) nameByTeam.set(t.id, name);
  }

  const teamsByRoot = new Map<string, Set<string>>();
  for (const r of input.teamRoots) {
    if (!nameByTeam.has(r.team_id)) continue;
    let set = teamsByRoot.get(r.root_id);
    if (!set) {
      set = new Set<string>();
      teamsByRoot.set(r.root_id, set);
    }
    set.add(r.team_id);
  }

  const out = new Map<string, RootVia>();
  for (const [rootId, teamIds] of teamsByRoot) {
    const teamNames = Array.from(teamIds, (id) => nameByTeam.get(id) as string).sort((a, b) =>
      a.localeCompare(b)
    );
    out.set(rootId, { teamNames, direct: input.directRootIds.has(rootId) });
  }
  return out;
}
