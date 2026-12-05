// src/features/sharing/lib/teamsCore.ts
//
// M9-B: PURE. Teams: shaping the rows the server returns, the rules the screens apply, and the
// plain-language wording. No DB, no network, no React, no supabaseClient import, so it runs in the
// node test environment. The server (migration F: policies, the 25 cap, the attach rule) is the
// authority; these give instant feedback and turn its error words into sentences.

import { personLabel, type ProfileRow } from "@/features/sharing/lib/shareInfo";

export const TEAM_CAP = 25;
export const TEAM_NAME_MAX = 60;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ---------------------------------------------------------------- name

export type TeamNameCheck = { ok: true; name: string } | { ok: false; text: string };

/** Trimmed name, 1 to 60 characters (the server enforces the same range). */
export function checkTeamName(input: string): TeamNameCheck {
  const name = input.trim();
  if (name === "") return { ok: false, text: "Give the team a name." };
  if (name.length > TEAM_NAME_MAX) {
    return { ok: false, text: `Keep the team name to ${TEAM_NAME_MAX} characters or fewer.` };
  }
  return { ok: true, name };
}

// ---------------------------------------------------------------- team list

export interface TeamRow {
  id: string;
  owner_id: string;
  name: string;
}

export interface TeamMemberRow {
  team_id: string;
  user_id: string;
}

export interface MemberView {
  userId: string;
  /** Handle without the @, or null when the profile is not visible. */
  handle: string | null;
  label: string;
  isOwner: boolean;
  isMe: boolean;
  /** "remove": the owner removes someone else. "leave": I leave. null: nothing to offer. */
  action: "remove" | "leave" | null;
}

export interface TeamView {
  id: string;
  name: string;
  ownerId: string;
  isOwner: boolean;
  memberCount: number;
  /** True at the cap: the add field is disabled. */
  atCap: boolean;
  /** "3 people" */
  countText: string;
  /** Owner first, then by label. */
  members: MemberView[];
}

/**
 * Teams I own or belong to, with their members. Owned teams first, then by name. Members of a
 * team that the server did not return are ignored. The owner row can never be removed, and the
 * owner cannot "leave" (they delete the team instead), so the owner's row has no action.
 */
export function buildTeams(input: {
  me: string;
  teams: readonly TeamRow[];
  members: readonly TeamMemberRow[];
  profiles: readonly ProfileRow[];
}): TeamView[] {
  const profileById = new Map(input.profiles.map((p) => [p.user_id, p]));
  const idsByTeam = new Map<string, string[]>();
  for (const m of input.members) {
    const list = idsByTeam.get(m.team_id) ?? [];
    if (!list.includes(m.user_id)) list.push(m.user_id);
    idsByTeam.set(m.team_id, list);
  }

  const views = input.teams.map((t): TeamView => {
    const isOwner = t.owner_id === input.me;
    const members = (idsByTeam.get(t.id) ?? []).map((userId): MemberView => {
      const p = profileById.get(userId);
      const memberIsOwner = userId === t.owner_id;
      const isMe = userId === input.me;
      const action: MemberView["action"] = memberIsOwner
        ? null
        : isOwner
          ? "remove"
          : isMe
            ? "leave"
            : null;
      return { userId, handle: p ? p.handle : null, label: personLabel(p), isOwner: memberIsOwner, isMe, action };
    });
    members.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.label.localeCompare(b.label));
    return {
      id: t.id,
      name: t.name,
      ownerId: t.owner_id,
      isOwner,
      memberCount: members.length,
      atCap: members.length >= TEAM_CAP,
      countText: plural(members.length, "person", "people"),
      members,
    };
  });

  return views.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- teams attached to a share

export interface AttachmentRow {
  team_id: string;
  shared_by: string;
}

export interface TeamAttachRow {
  teamId: string;
  /** The team's name, or "A team" when I can no longer see it (I was removed from it). */
  name: string;
  /** Null when the member list is not visible to me. */
  memberCount: number | null;
  /** "Design team · 4 people", or just the name when the count is unknown. */
  label: string;
  /** The team owner or the person who attached it may detach it. */
  canDetach: boolean;
}

export const UNKNOWN_TEAM = "A team";

/**
 * One row per team a share root is attached to, for the share dialog's people list. teams holds
 * the teams I can see; an attachment whose team I cannot see still shows (as UNKNOWN_TEAM) so an
 * author is never unaware that a share reaches a team.
 */
export function buildAttachRows(input: {
  me: string;
  attachments: readonly AttachmentRow[];
  teams: readonly TeamRow[];
  memberCounts: ReadonlyMap<string, number>;
}): TeamAttachRow[] {
  const teamById = new Map(input.teams.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const rows: TeamAttachRow[] = [];
  for (const a of input.attachments) {
    if (seen.has(a.team_id)) continue;
    seen.add(a.team_id);
    const team = teamById.get(a.team_id);
    const name = team ? team.name : UNKNOWN_TEAM;
    const count = team ? (input.memberCounts.get(a.team_id) ?? null) : null;
    rows.push({
      teamId: a.team_id,
      name,
      memberCount: count,
      label: count === null ? name : `${name} · ${plural(count, "person", "people")}`,
      canDetach: a.shared_by === input.me || team?.owner_id === input.me,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- what a team has attached (F117)

export interface TeamAttachmentView {
  rootId: string;
  /** The share root's title, "Untitled" when blank, or "A shared note" when it cannot be read. */
  title: string;
  /** "added by you", "added by @amy", or "added by someone". */
  byText: string;
  /** The team owner, or the person who added it, may detach it. */
  canDetach: boolean;
}

export const UNKNOWN_ROOT_TITLE = "A shared note";

/**
 * What one team has attached, for the team's card. The owner needs this (a removed member's notes
 * stay attached until detached, decision T-F). roots holds the share roots I could read.
 */
export function buildTeamAttachments(input: {
  me: string;
  teamOwnerId: string;
  attachments: readonly { root_id: string; shared_by: string }[];
  roots: readonly { id: string; title: string }[];
  profiles: readonly ProfileRow[];
}): TeamAttachmentView[] {
  const rootById = new Map(input.roots.map((r) => [r.id, r]));
  const profileById = new Map(input.profiles.map((p) => [p.user_id, p]));
  const seen = new Set<string>();
  const rows: TeamAttachmentView[] = [];
  for (const a of input.attachments) {
    if (seen.has(a.root_id)) continue;
    seen.add(a.root_id);
    const root = rootById.get(a.root_id);
    const title = root ? root.title.trim() || "Untitled" : UNKNOWN_ROOT_TITLE;
    const p = profileById.get(a.shared_by);
    const byText = a.shared_by === input.me ? "added by you" : p ? `added by @${p.handle}` : "added by someone";
    rows.push({
      rootId: a.root_id,
      title,
      byText,
      canDetach: a.shared_by === input.me || input.teamOwnerId === input.me,
    });
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title));
}

/** Teams I belong to that this share is not attached to yet (the share dialog's picker). */
export function teamsAvailableToAttach(teams: readonly TeamView[], attached: readonly TeamAttachRow[]): TeamView[] {
  const taken = new Set(attached.map((a) => a.teamId));
  return teams.filter((t) => !taken.has(t.id));
}

// ---------------------------------------------------------------- wording

export function teamCreatedLine(name: string): string {
  return `Created ${name}. You are its first member.`;
}

export function memberAddedLine(handle: string, teamName: string): string {
  return `Added @${handle} to ${teamName}. They can read everything shared through the team now.`;
}

export function memberRemovedLine(handle: string | null, teamName: string): string {
  return handle ? `Removed @${handle} from ${teamName}.` : `Removed that person from ${teamName}.`;
}

export function teamLeftLine(teamName: string): string {
  return `You left ${teamName}.`;
}

export function attachedLine(teamName: string): string {
  return `Shared with ${teamName}. Its members can read the published copy now.`;
}

export function detachedLine(teamName: string): string {
  return `Stopped sharing with ${teamName}.`;
}

export function removeMemberConfirmText(handle: string | null, teamName: string): string {
  const who = handle ? `@${handle}` : "that person";
  return `Remove ${who} from ${teamName}? They lose access to everything shared through the team at once. Notes they added to the team stay shared with it until you stop sharing them.`;
}

export function leaveTeamConfirmText(teamName: string): string {
  return `Leave ${teamName}? You lose access to everything shared through the team at once. Notes you added to it stay shared with its members until you or the team owner stop sharing them.`;
}

export function deleteTeamConfirmText(teamName: string): string {
  return `Delete ${teamName}? Every member loses access to everything shared through it at once. The notes themselves are not deleted.`;
}

export function detachConfirmText(teamName: string): string {
  return `Stop sharing this note with ${teamName}? Its members lose access at once, unless you also shared it with them directly.`;
}

export const TEAM_FULL_TEXT = `A team holds at most ${TEAM_CAP} people, you included.`;

export type TeamAction = "create" | "rename" | "delete" | "member_add" | "member_remove" | "attach" | "detach";

/**
 * One sentence for an error the server answered with, or null when it is not one of ours (the
 * caller then words it with classifyError, which covers offline and server problems).
 */
export function teamErrorText(err: { message?: string; code?: string | null }, action: TeamAction): string | null {
  const msg = err.message ?? "";
  const code = err.code ?? null;
  if (msg.includes("not_signed_in")) return "You're signed out. Sign in under Settings, then Sync, and try again.";
  if (msg.includes("team_full")) return TEAM_FULL_TEXT;

  switch (action) {
    case "create":
    case "rename":
      if (code === "23514") return `Use a team name of 1 to ${TEAM_NAME_MAX} characters.`;
      if (code === "42501") return "Teams are not available on this server yet.";
      return null;
    case "member_add":
      if (code === "23505") return "That person is already in the team.";
      if (code === "23503") return "That person could not be found.";
      if (code === "42501") return "Only the team owner can add people.";
      return null;
    case "attach":
      if (code === "23505") return "This note is already shared with that team.";
      if (code === "23503") return "That team or note could not be found.";
      if (code === "42501") return "You can only share your own notes with a team, and only while they are shared.";
      return null;
    case "delete":
    case "member_remove":
    case "detach":
      if (code === "42501") return "You don't have permission to do that.";
      return null;
  }
}

/** A delete that matched no row. RLS answers "nothing deleted", not an error, so this words it. */
export function nothingChangedText(action: "member_remove" | "detach" | "delete" | "rename"): string {
  switch (action) {
    case "member_remove":
      return "Nothing was removed. The team owner can't be removed, and only the owner can remove other people.";
    case "detach":
      return "Nothing was changed. Only the team owner, or the person who added this note, can stop sharing it with the team.";
    case "delete":
      return "Nothing was deleted. Only the team owner can delete a team.";
    case "rename":
      return "Nothing was changed. Only the team owner can rename a team.";
  }
}
