// src/features/sharing/lib/shareInfo.ts
//
// M5 slice 5.5a: PURE. What the reopened share dialog shows about an existing share: the people
// who have access (handles come from get_profiles) and the state line. No DB, no network.

import { buildStateLine } from "@/features/sharing/lib/shareDialogText";
import type { TeamAttachRow } from "@/features/sharing/lib/teamsCore";

export interface GrantRow {
  user_id: string;
  role: string;
}

export interface ProfileRow {
  user_id: string;
  handle: string;
  display_name: string | null;
}

export interface PersonRow {
  userId: string;
  /** The person's handle without the @, or null when the profile is not visible. */
  handle: string | null;
  /** "@handle" or "@handle · Display Name"; a plain fallback when the profile is not available. */
  label: string;
  /** "Can read" and so on. */
  role: string;
}

export const UNKNOWN_PERSON = "Someone (name unavailable)";

export function roleText(role: string): string {
  switch (role) {
    case "read":
      return "Can read";
    case "suggest":
      return "Can suggest";
    case "edit":
      return "Can edit";
    default:
      return role;
  }
}

/** "@handle" or "@handle · Display Name"; the fallback when the profile is not visible. */
export function personLabel(p: ProfileRow | undefined): string {
  if (!p) return UNKNOWN_PERSON;
  return p.display_name ? `@${p.handle} · ${p.display_name}` : `@${p.handle}`;
}

/** One row per grant, sorted by label. A grantee with no visible profile gets the fallback label. */
export function buildPeopleRows(grants: readonly GrantRow[], profiles: readonly ProfileRow[]): PersonRow[] {
  const byId = new Map(profiles.map((p) => [p.user_id, p]));
  const rows = grants.map((g): PersonRow => {
    const p = byId.get(g.user_id);
    return { userId: g.user_id, handle: p ? p.handle : null, label: personLabel(p), role: roleText(g.role) };
  });
  return rows.sort((a, b) => a.label.localeCompare(b.label));
}

export type ShareInfo =
  | { kind: "none" }
  | { kind: "active"; rootCopyId: string; people: PersonRow[]; teams: TeamAttachRow[]; changed: number }
  | { kind: "error"; text: string };

/** The state line for an active share (always linked: unlinked shares are treated as no share). */
export function activeStateLine(info: Extract<ShareInfo, { kind: "active" }>): string {
  return buildStateLine({ people: info.people.length, teams: info.teams.length, state: "linked", changed: info.changed });
}
