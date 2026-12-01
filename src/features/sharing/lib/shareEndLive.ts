// src/features/sharing/lib/shareEndLive.ts
//
// M5 slice 5.5b-2: LIVE. The two ways to end a share, wrapped for the dialog: Unlink and Stop
// sharing (shareActions.ts does the work). Never throws. Never import this file from a test.

import { classifyError } from "@/features/sync/lib/classifyError";
import { stopSharing, unlinkShare } from "@/features/sharing/lib/shareActions";
import { endFailureText, type EndKind } from "@/features/sharing/lib/shareManage";

export type EndOutcome = { ok: true } | { ok: false; text: string };

export async function endShare(kind: EndKind, rootCopyId: string): Promise<EndOutcome> {
  try {
    const r = kind === "unlink" ? await unlinkShare(rootCopyId) : await stopSharing(rootCopyId);
    if (r.ok) return { ok: true };
    return { ok: false, text: endFailureText(r.reason) ?? classifyError(new Error(r.message), "apply").text };
  } catch (err) {
    return { ok: false, text: classifyError(err, "apply").text };
  }
}
