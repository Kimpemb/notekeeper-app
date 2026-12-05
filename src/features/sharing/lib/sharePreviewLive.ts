// src/features/sharing/lib/sharePreviewLive.ts
//
// M5 slice 5.4b: LIVE. Runs the planner as a DRY RUN for the share dialog: reads the local
// database, writes nothing, creates no notes. Never import this file from a test.

import { planPublish } from "@/features/sharing/lib/publishPlan";
import { loadPublishState } from "@/features/sharing/lib/publishMirror";
import { getDb } from "@/features/notes/db/client";
import { loadVault } from "@/features/sharing/lib/publishLive";
import { buildPreviewExtras } from "@/features/sharing/lib/previewExtras";
import { summarizePlan, type PreviewSummary } from "@/features/sharing/lib/sharePreview";

/** Never throws: a failed read comes back as a plain sentence. */
export async function loadSharePreview(rootId: string): Promise<PreviewSummary> {
  try {
    const state = await loadPublishState();
    const { vault } = await loadVault(rootId);
    const plan = planPublish({
      rootId,
      vault,
      containerId: state.containerId,
      existingLinks: state.links,
      linkRoots: state.linkRoots,
      knownBlocks: state.blocks,
      newId: () => crypto.randomUUID(),
    });
    const summary = summarizePlan(plan);
    return summary.ok ? { ...summary, extras: buildPreviewExtras(plan) } : summary;
  } catch (err) {
    console.warn("[share] preview failed:", err);
    return { ok: false, text: "Could not check this note. Close this window and try again." };
  }
}

/** True when this source root already has a LINKED share in the local mirror (a republish). */
export async function hasLinkedShare(rootId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const rows = await db.select<{ n: number }[]>(
      "SELECT COUNT(*) AS n FROM publish_shares WHERE source_root_id = $1 AND state = 'linked'",
      [rootId]
    );
    return (rows[0]?.n ?? 0) > 0;
  } catch {
    return false;
  }
}
