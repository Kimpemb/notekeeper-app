// src/features/sharing/lib/sharePreviewLive.ts
//
// M5 slice 5.4b: LIVE. Runs the planner as a DRY RUN for the share dialog: reads the local
// database, writes nothing, creates no notes. Never import this file from a test.

import { planPublish } from "@/features/sharing/lib/publishPlan";
import { loadPublishState } from "@/features/sharing/lib/publishMirror";
import { loadVault } from "@/features/sharing/lib/publishLive";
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
      knownBlocks: state.blocks,
      newId: () => crypto.randomUUID(),
    });
    return summarizePlan(plan);
  } catch (err) {
    console.warn("[share] preview failed:", err);
    return { ok: false, text: "Could not check this note. Close this window and try again." };
  }
}
