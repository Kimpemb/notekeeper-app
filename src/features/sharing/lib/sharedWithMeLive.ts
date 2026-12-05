// src/features/sharing/lib/sharedWithMeLive.ts
//
// M6 slice 6.2: LIVE. Reads what a reader may see of notes shared with them. Read-only: it writes
// nothing, to the server or to the local database. Shared notes are NEVER written to the local
// notes table, note_blocks, FTS or the embedding queue (M6 isolation rule). Never import this file
// from a test.
//
// All three functions never throw. A failure comes back as { ok: false, ... } (sharedLoadResult.ts).
// "No access" is an answer, not an error: when access is removed, the server returns no rows.

import { supabase } from "@/features/sync/db/supabaseClient";
import {
  NO_ACCESS,
  loadFailure,
  type LoadFailure,
  type ShareTreeResult,
  type SharedListResult,
  type SharedNoteResult,
} from "@/features/sharing/lib/sharedLoadResult";
import { buildViaMap, type RootVia, type TeamNameRow, type TeamRootRow } from "@/features/sharing/lib/sharedVia";
import {
  buildShareList,
  buildShareTree,
  grantsFromRoots,
  isoToMs,
  newestUpdated,
  type GrantRow,
  type MyRootRow,
  type ProfileRow,
  type RootRow,
  type TreeRow,
} from "@/features/sharing/lib/sharedRows";

async function myUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

/** Migration F missing on the server: PostgREST answers PGRST202, Postgres 42883. */
function functionMissing(err: { code?: string | null; message?: string }): boolean {
  return err.code === "PGRST202" || err.code === "42883" || (err.message ?? "").includes("my_share_roots");
}

/**
 * The grant rows the list is built from. Team access has no grant row, so it comes from
 * my_share_roots(). Filtering by user_id in the fallback matters: an author also sees the grants
 * on their own roots.
 */
async function loadMyGrants(me: string): Promise<GrantRow[] | LoadFailure> {
  const rpcRes = await supabase.rpc("my_share_roots");
  if (!rpcRes.error) return grantsFromRoots((rpcRes.data ?? []) as MyRootRow[]);
  if (!functionMissing(rpcRes.error)) return loadFailure(rpcRes.error);

  const grantRes = await supabase.from("note_shares").select("note_id, role").eq("user_id", me);
  if (grantRes.error) return loadFailure(grantRes.error);
  return (grantRes.data ?? []) as GrantRow[];
}

/**
 * M9-D: how each share reached me, for the "via Design" label. Plain selects only, all of them
 * rows the reader may already read: the roots attached to teams I belong to, those teams' names,
 * and my own direct grants. Never throws. Any failure means no labels, never a failed list.
 */
async function loadVia(me: string, rootIds: string[]): Promise<Map<string, RootVia>> {
  const none = new Map<string, RootVia>();
  if (rootIds.length === 0) return none;
  try {
    const trRes = await supabase.from("team_shared_roots").select("team_id, root_id").in("root_id", rootIds);
    if (trRes.error) {
      console.warn("[shared] team roots failed:", trRes.error.message);
      return none;
    }
    const teamRoots = (trRes.data ?? []) as TeamRootRow[];
    if (teamRoots.length === 0) return none;

    const teamIds = Array.from(new Set(teamRoots.map((r) => r.team_id)));
    const [teamsRes, directRes] = await Promise.all([
      supabase.from("teams").select("id, name").in("id", teamIds),
      supabase.from("note_shares").select("note_id").eq("user_id", me).in("note_id", rootIds),
    ]);
    if (teamsRes.error) {
      console.warn("[shared] team names failed:", teamsRes.error.message);
      return none;
    }
    const directRootIds = new Set(
      directRes.error ? [] : ((directRes.data ?? []) as { note_id: string }[]).map((r) => r.note_id)
    );
    return buildViaMap({ teamRoots, teams: (teamsRes.data ?? []) as TeamNameRow[], directRootIds });
  } catch (err) {
    console.warn("[shared] via failed:", err);
    return none;
  }
}

/**
 * Every share root someone has granted me, newest first.
 * 1. The roots I may read, direct or through a team: one server call (my_share_roots). Before
 *    migration F is on the server it does not exist, so the old direct-grant query is the fallback.
 * 2. The root notes by id (the reader select policy allows it).
 * 3. get_profiles for the owners. A failure here is tolerated: authors show as "Unknown sender".
 * 4. The newest updated_at of each share's tree (M6-E), one small query per root so the 1,000-row
 *    page limit can never hide the newest note.
 * 5. M9-D: how each share reached me (directly, through which teams). A failure here is tolerated:
 *    the rows just show no team label.
 */
export async function loadSharedWithMe(): Promise<SharedListResult> {
  try {
    const me = await myUserId();
    if (!me) return loadFailure(new Error("signed out"));

    const grants = await loadMyGrants(me);
    if (!Array.isArray(grants)) return grants;
    if (grants.length === 0) return { ok: true, items: [] };

    const rootRes = await supabase
      .from("notes")
      .select("id, title, owner_id")
      .in("id", grants.map((g) => g.note_id))
      .eq("is_published", true)
      .is("deleted_at", null);
    if (rootRes.error) return loadFailure(rootRes.error);
    const roots = (rootRes.data ?? []) as RootRow[];

    const viaPromise = loadVia(me, roots.map((r) => r.id));

    let profiles: ProfileRow[] = [];
    const ownerIds = Array.from(new Set(roots.map((r) => r.owner_id)));
    if (ownerIds.length > 0) {
      const profRes = await supabase.rpc("get_profiles", { p_user_ids: ownerIds });
      if (!profRes.error) profiles = (profRes.data ?? []) as ProfileRow[];
      else console.warn("[shared] get_profiles failed:", profRes.error.message);
    }

    const newestByRoot = new Map<string, number>();
    await Promise.all(
      roots.map(async (r) => {
        const res = await supabase
          .from("notes")
          .select("updated_at")
          .eq("share_root_id", r.id)
          .is("deleted_at", null)
          .order("updated_at", { ascending: false })
          .limit(1);
        const row = !res.error ? ((res.data ?? []) as { updated_at: string | null }[])[0] : undefined;
        const ms = isoToMs(row?.updated_at);
        if (ms !== null) newestByRoot.set(r.id, ms);
      })
    );

    const via = await viaPromise;
    return { ok: true, items: buildShareList({ grants, roots, profiles, newestByRoot, via }) };
  } catch (err) {
    console.warn("[shared] list failed:", err);
    return loadFailure(err);
  }
}

/**
 * The tree of one share: titles only. One page (the 1,000-note cap means it fits).
 * No rows, or no root row, means access is gone: NO_ACCESS.
 */
export async function loadShareTree(rootId: string): Promise<ShareTreeResult> {
  try {
    const res = await supabase
      .from("notes")
      .select("id, title, parent_id, sort_order, updated_at")
      .eq("share_root_id", rootId)
      .is("deleted_at", null)
      .limit(1000);
    if (res.error) return loadFailure(res.error);
    const rows = (res.data ?? []) as TreeRow[];
    const tree = buildShareTree(rows, rootId);
    if (!tree) return NO_ACCESS;
    return { ok: true, tree, updated: newestUpdated(rows) };
  } catch (err) {
    console.warn("[shared] tree failed:", err);
    return loadFailure(err);
  }
}

/**
 * One shared note with its content. The caller keeps it in memory only.
 * A note that is not part of a share (no share_root_id) is treated as no access, so the viewer can
 * never show one of the reader's own notes.
 */
export async function loadSharedNote(noteId: string): Promise<SharedNoteResult> {
  try {
    const res = await supabase
      .from("notes")
      .select("id, title, content, updated_at, owner_id, share_root_id")
      .eq("id", noteId)
      .is("deleted_at", null)
      .maybeSingle();
    if (res.error) return loadFailure(res.error);
    const row = res.data as {
      id: string;
      title: string | null;
      content: string | null;
      updated_at: string | null;
      owner_id: string;
      share_root_id: string | null;
    } | null;
    if (!row || !row.share_root_id) return NO_ACCESS;
    return {
      ok: true,
      note: {
        id: row.id,
        title: row.title ?? "",
        content: row.content ?? "{}",
        updatedAt: row.updated_at,
        ownerId: row.owner_id,
        shareRootId: row.share_root_id,
      },
    };
  } catch (err) {
    console.warn("[shared] note failed:", err);
    return loadFailure(err);
  }
}
