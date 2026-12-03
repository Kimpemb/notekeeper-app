// src/features/sharing/lib/shareInfoLive.ts
//
// M5 slice 5.5a: LIVE. Reads what the reopened share dialog needs. Read-only: it writes nothing.
// Never import this file from a test.
//
// Order: the local mirror finds the LINKED share of this source root; the server says whether
// that copy is still shared (Stop sharing clears the flag but keeps the mirror, decision 193);
// grants, attached teams and handles come from the server; "changed" is a local comparison
// (countChangedSources).

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import { planPublish } from "@/features/sharing/lib/publishPlan";
import { loadPublishState } from "@/features/sharing/lib/publishMirror";
import { loadVault } from "@/features/sharing/lib/publishLive";
import { countChangedSources } from "@/features/sharing/lib/shareDialogText";
import { buildPeopleRows, type GrantRow, type ProfileRow, type ShareInfo } from "@/features/sharing/lib/shareInfo";
import { loadRootTeams } from "@/features/sharing/lib/teamsLive";

/** Never throws. kind "none" means: no linked share, or it was stopped. The form is shown. */
export async function loadShareInfo(sourceRootId: string): Promise<ShareInfo> {
  try {
    const db = await getDb();
    const shares = await db.select<{ root_copy_id: string }[]>(
      `SELECT root_copy_id FROM publish_shares
       WHERE source_root_id = $1 AND state = 'linked'
       ORDER BY created_at DESC LIMIT 1`,
      [sourceRootId]
    );
    if (shares.length === 0) return { kind: "none" };
    const rootCopyId = shares[0].root_copy_id;

    const noteRes = await supabase.from("notes").select("is_published").eq("id", rootCopyId).maybeSingle();
    if (noteRes.error) return { kind: "error", text: classifyError(noteRes.error, "load").text };
    if (!noteRes.data || !(noteRes.data as { is_published: boolean | null }).is_published) {
      return { kind: "none" };
    }

    const grantRes = await supabase.from("note_shares").select("user_id, role").eq("note_id", rootCopyId);
    if (grantRes.error) return { kind: "error", text: classifyError(grantRes.error, "load").text };
    const grants = (grantRes.data ?? []) as GrantRow[];

    let profiles: ProfileRow[] = [];
    if (grants.length > 0) {
      const profRes = await supabase.rpc("get_profiles", { p_user_ids: grants.map((g) => g.user_id) });
      // Migration E may not be on this server yet: show the people without names instead of failing.
      if (!profRes.error) profiles = (profRes.data ?? []) as ProfileRow[];
      else console.warn("[share] get_profiles failed:", profRes.error.message);
    }

    // Teams this share is attached to. A failure (migration F not on this server yet, or offline)
    // shows the people list without team rows instead of failing the dialog.
    const teamsRes = await loadRootTeams(rootCopyId);
    const teams = teamsRes.ok ? teamsRes.teams : [];
    if (!teamsRes.ok) console.warn("[share] team rows unavailable:", teamsRes.text);

    const state = await loadPublishState();
    const { vault, revisions } = await loadVault(sourceRootId);
    const plan = planPublish({
      rootId: sourceRootId,
      vault,
      containerId: state.containerId,
      existingLinks: state.links,
      linkRoots: state.linkRoots,
      knownBlocks: state.blocks,
      newId: () => crypto.randomUUID(),
    });
    let changed = 0;
    if (plan.ok) {
      const links = await db.select<{ source_note_id: string; last_published_source_revision: number }[]>(
        `SELECT source_note_id, last_published_source_revision FROM publish_links WHERE root_copy_id = $1`,
        [rootCopyId]
      );
      changed = countChangedSources({
        sourceIds: plan.notes.map((n) => n.sourceId),
        links,
        revisions,
      });
    }

    return { kind: "active", rootCopyId, people: buildPeopleRows(grants, profiles), teams, changed };
  } catch (err) {
    console.warn("[share] info failed:", err);
    return { kind: "error", text: classifyError(err, "load").text };
  }
}
