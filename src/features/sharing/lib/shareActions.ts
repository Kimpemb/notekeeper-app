// src/features/sharing/lib/shareActions.ts
//
// M4.4c-2: the two ways to end a share. LIVE (supabase, local db). No UI yet.
// Never import this file from a test.
//
//   unlinkShare(rootCopyId)  Unlink: the copy stays shared with its readers but is disconnected
//                            from its source. A later publish of the source makes a NEW copy.
//   stopSharing(rootCopyId)  Stop sharing: everyone loses access, the copy stays in the vault,
//                            private. The mirror rows stay, so sharing the same source again
//                            reuses the same copy ids (decision 169).

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { mapUnshareError, type UnshareFailure } from "@/features/sharing/lib/shareActionsCore";

export type UnlinkOutcome =
  | { ok: true }
  | { ok: false; reason: "not_synced" | "server_error"; message: string };

/** Hosted row first (it is the authority for state), then the local mirror. */
export async function unlinkShare(rootCopyId: string): Promise<UnlinkOutcome> {
  const { data, error } = await supabase
    .from("publish_shares")
    .update({ state: "unlinked" })
    .eq("root_copy_id", rootCopyId)
    .select("root_copy_id");
  if (error) return { ok: false, reason: "server_error", message: error.message };
  if (!data || data.length === 0) {
    // No hosted row: the share was never synced (or is not yours). Nothing was changed.
    return { ok: false, reason: "not_synced", message: "This share is not on the server yet. Publish it first." };
  }
  const db = await getDb();
  await db.execute(`UPDATE publish_shares SET state = 'unlinked' WHERE root_copy_id = $1`, [rootCopyId]);
  return { ok: true };
}

export type StopOutcome = { ok: true; notes: number } | { ok: false; reason: UnshareFailure; message: string };

export async function stopSharing(rootCopyId: string): Promise<StopOutcome> {
  const { data, error } = await supabase.rpc("unshare_note", { p_root_id: rootCopyId });
  if (error) return { ok: false, reason: mapUnshareError(error), message: error.message };
  const r = (data ?? {}) as { notes?: number };
  return { ok: true, notes: r.notes ?? 0 };
}
