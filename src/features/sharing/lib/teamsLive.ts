// src/features/sharing/lib/teamsLive.ts
//
// M9-B: LIVE. Teams on the server: list, create, rename, delete, add and remove members, attach
// and detach a share root. Thin wrappers over the tables and policies of migration F. Nothing here
// is written to the local database. Never import this file from a test.
//
// Every function returns a value and never throws. Row security answers a forbidden delete with
// "no rows", not an error, so deletes ask for the deleted rows back and treat none as "nothing
// changed" (nothingChangedText).

import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import { lookupHandle } from "@/features/sharing/lib/handlesLive";
import type { ProfileRow } from "@/features/sharing/lib/shareInfo";
import {
  buildAttachRows,
  buildTeamAttachments,
  buildTeams,
  checkTeamName,
  nothingChangedText,
  teamErrorText,
  type AttachmentRow,
  type TeamAction,
  type TeamAttachRow,
  type TeamAttachmentView,
  type TeamMemberRow,
  type TeamRow,
  type TeamView,
} from "@/features/sharing/lib/teamsCore";

export type TeamOutcome = { ok: true } | { ok: false; text: string };
export type TeamsResult = { ok: true; teams: TeamView[] } | { ok: false; text: string };
export type CreateTeamResult = { ok: true; id: string; name: string } | { ok: false; text: string };
export type AddMemberResult = { ok: true; handle: string } | { ok: false; text: string };
export type RootTeamsResult = { ok: true; teams: TeamAttachRow[] } | { ok: false; text: string };
export type TeamAttachmentsResult = { ok: true; rows: TeamAttachmentView[] } | { ok: false; text: string };

const PROFILE_CHUNK = 200;

function fail(err: unknown, action: TeamAction, context: "load" | "apply" = "apply"): { ok: false; text: string } {
  const e = err as { message?: string; code?: string | null } | null;
  const mapped = e ? teamErrorText(e, action) : null;
  return { ok: false, text: mapped ?? classifyError(err, context).text };
}

async function myUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

/** get_profiles allows 200 ids per call. A failure is tolerated: people show without names. */
async function fetchProfiles(userIds: string[]): Promise<ProfileRow[]> {
  const out: ProfileRow[] = [];
  const ids = Array.from(new Set(userIds));
  for (let i = 0; i < ids.length; i += PROFILE_CHUNK) {
    const res = await supabase.rpc("get_profiles", { p_user_ids: ids.slice(i, i + PROFILE_CHUNK) });
    if (res.error) {
      console.warn("[teams] get_profiles failed:", res.error.message);
      continue;
    }
    out.push(...((res.data ?? []) as ProfileRow[]));
  }
  return out;
}

/** Teams I own or belong to, with members and their handles. */
export async function loadTeams(): Promise<TeamsResult> {
  try {
    const me = await myUserId();
    if (!me) return { ok: false, text: "You're signed out. Sign in under Settings, then Sync, and try again." };

    const teamRes = await supabase.from("teams").select("id, owner_id, name");
    if (teamRes.error) return fail(teamRes.error, "create", "load");
    const teams = (teamRes.data ?? []) as TeamRow[];
    if (teams.length === 0) return { ok: true, teams: [] };

    const memRes = await supabase
      .from("team_members")
      .select("team_id, user_id")
      .in("team_id", teams.map((t) => t.id));
    if (memRes.error) return fail(memRes.error, "create", "load");
    const members = (memRes.data ?? []) as TeamMemberRow[];

    const profiles = await fetchProfiles(members.map((m) => m.user_id));
    return { ok: true, teams: buildTeams({ me, teams, members, profiles }) };
  } catch (err) {
    console.warn("[teams] load failed:", err);
    return fail(err, "create", "load");
  }
}

export async function createTeam(nameInput: string): Promise<CreateTeamResult> {
  const check = checkTeamName(nameInput);
  if (!check.ok) return { ok: false, text: check.text };
  try {
    const me = await myUserId();
    if (!me) return fail({ message: "not_signed_in" }, "create");
    const { data, error } = await supabase
      .from("teams")
      .insert({ owner_id: me, name: check.name })
      .select("id")
      .single();
    if (error) return fail(error, "create");
    return { ok: true, id: (data as { id: string }).id, name: check.name };
  } catch (err) {
    return fail(err, "create");
  }
}

export async function renameTeam(teamId: string, nameInput: string): Promise<TeamOutcome> {
  const check = checkTeamName(nameInput);
  if (!check.ok) return { ok: false, text: check.text };
  try {
    const { data, error } = await supabase.from("teams").update({ name: check.name }).eq("id", teamId).select("id");
    if (error) return fail(error, "rename");
    if (!data || data.length === 0) return { ok: false, text: nothingChangedText("rename") };
    return { ok: true };
  } catch (err) {
    return fail(err, "rename");
  }
}

export async function deleteTeam(teamId: string): Promise<TeamOutcome> {
  try {
    const { data, error } = await supabase.from("teams").delete().eq("id", teamId).select("id");
    if (error) return fail(error, "delete");
    if (!data || data.length === 0) return { ok: false, text: nothingChangedText("delete") };
    return { ok: true };
  } catch (err) {
    return fail(err, "delete");
  }
}

/** Looks the person up by exact handle, then adds them. Owner only (the server enforces it). */
export async function addMemberByHandle(teamId: string, handleInput: string): Promise<AddMemberResult> {
  try {
    const found = await lookupHandle(handleInput);
    if (found.error) return { ok: false, text: found.error };
    if (!found.profile) return { ok: false, text: "Nobody has that handle. Check the spelling." };
    const { error } = await supabase.from("team_members").insert({ team_id: teamId, user_id: found.profile.userId });
    if (error) return fail(error, "member_add");
    return { ok: true, handle: found.profile.handle };
  } catch (err) {
    return fail(err, "member_add");
  }
}

/** The owner removes someone, or a member removes themselves (leave). */
export async function removeMember(teamId: string, userId: string): Promise<TeamOutcome> {
  try {
    const { data, error } = await supabase
      .from("team_members")
      .delete()
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .select("user_id");
    if (error) return fail(error, "member_remove");
    if (!data || data.length === 0) return { ok: false, text: nothingChangedText("member_remove") };
    return { ok: true };
  } catch (err) {
    return fail(err, "member_remove");
  }
}

/** Share a root I own with a team I belong to. Role is read (Tier 1). */
export async function attachRoot(teamId: string, rootId: string): Promise<TeamOutcome> {
  try {
    const me = await myUserId();
    if (!me) return fail({ message: "not_signed_in" }, "attach");
    const { error } = await supabase
      .from("team_shared_roots")
      .insert({ team_id: teamId, root_id: rootId, role: "read", shared_by: me });
    if (error) return fail(error, "attach");
    return { ok: true };
  } catch (err) {
    return fail(err, "attach");
  }
}

/** The team owner detaches anything; a member detaches what they added. */
export async function detachRoot(teamId: string, rootId: string): Promise<TeamOutcome> {
  try {
    const { data, error } = await supabase
      .from("team_shared_roots")
      .delete()
      .eq("team_id", teamId)
      .eq("root_id", rootId)
      .select("root_id");
    if (error) return fail(error, "detach");
    if (!data || data.length === 0) return { ok: false, text: nothingChangedText("detach") };
    return { ok: true };
  } catch (err) {
    return fail(err, "detach");
  }
}

/**
 * The teams one share root is attached to, for the reopened share dialog. A failure comes back as
 * { ok: false }: the caller shows the people list without team rows rather than failing the
 * dialog. Migration F may not be on this server yet, which reads as an error here too.
 */
export async function loadRootTeams(rootId: string): Promise<RootTeamsResult> {
  try {
    const me = await myUserId();
    if (!me) return fail({ message: "not_signed_in" }, "attach");

    const attRes = await supabase.from("team_shared_roots").select("team_id, shared_by").eq("root_id", rootId);
    if (attRes.error) return fail(attRes.error, "attach", "load");
    const attachments = (attRes.data ?? []) as AttachmentRow[];
    if (attachments.length === 0) return { ok: true, teams: [] };

    const ids = attachments.map((a) => a.team_id);
    const teamRes = await supabase.from("teams").select("id, owner_id, name").in("id", ids);
    if (teamRes.error) return fail(teamRes.error, "attach", "load");
    const teams = (teamRes.data ?? []) as TeamRow[];

    const memRes = await supabase.from("team_members").select("team_id, user_id").in("team_id", ids);
    const counts = new Map<string, number>();
    if (!memRes.error) {
      for (const m of (memRes.data ?? []) as TeamMemberRow[]) counts.set(m.team_id, (counts.get(m.team_id) ?? 0) + 1);
    }

    return { ok: true, teams: buildAttachRows({ me, attachments, teams, memberCounts: counts }) };
  } catch (err) {
    console.warn("[teams] root teams failed:", err);
    return fail(err, "attach", "load");
  }
}

/**
 * What one team has attached (F117), for the team's card. Titles come from the notes the caller
 * may read; a root that cannot be read shows a plain fallback. Names are best effort.
 */
export async function loadTeamAttachments(team: { id: string; ownerId: string }): Promise<TeamAttachmentsResult> {
  try {
    const me = await myUserId();
    if (!me) return fail({ message: "not_signed_in" }, "attach", "load");

    const attRes = await supabase.from("team_shared_roots").select("root_id, shared_by").eq("team_id", team.id);
    if (attRes.error) return fail(attRes.error, "attach", "load");
    const attachments = (attRes.data ?? []) as { root_id: string; shared_by: string }[];
    if (attachments.length === 0) return { ok: true, rows: [] };

    const rootRes = await supabase
      .from("notes")
      .select("id, title")
      .in("id", attachments.map((a) => a.root_id));
    const roots = rootRes.error ? [] : ((rootRes.data ?? []) as { id: string; title: string }[]);

    const profiles = await fetchProfiles(attachments.map((a) => a.shared_by));
    return {
      ok: true,
      rows: buildTeamAttachments({ me, teamOwnerId: team.ownerId, attachments, roots, profiles }),
    };
  } catch (err) {
    console.warn("[teams] team attachments failed:", err);
    return fail(err, "attach", "load");
  }
}
