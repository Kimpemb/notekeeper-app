// src/features/sharing/lib/shareGrantsLive.ts
//
// M5 slice 5.5b-1: LIVE. Add or remove one person's read access on an existing share, through
// the server functions share_grant and share_revoke. No publishing happens here (decision D-E).
// Never import this file from a test.

import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import { accessErrorText } from "@/features/sharing/lib/shareManage";

export type AccessOutcome = { ok: true } | { ok: false; text: string };

function failure(err: unknown): AccessOutcome {
  const e = err as { message?: string; code?: string | null } | null;
  const mapped = e ? accessErrorText(e) : null;
  return { ok: false, text: mapped ?? classifyError(err, "apply").text };
}

export async function grantAccess(rootCopyId: string, userId: string): Promise<AccessOutcome> {
  try {
    const { error } = await supabase.rpc("share_grant", {
      p_root_id: rootCopyId,
      p_user_id: userId,
      p_role: "read",
    });
    return error ? failure(error) : { ok: true };
  } catch (err) {
    return failure(err);
  }
}

export async function revokeAccess(rootCopyId: string, userId: string): Promise<AccessOutcome> {
  try {
    const { error } = await supabase.rpc("share_revoke", { p_root_id: rootCopyId, p_user_id: userId });
    return error ? failure(error) : { ok: true };
  } catch (err) {
    return failure(err);
  }
}
