// src/features/sharing/lib/sharePreview.ts
//
// M5 slice 5.4b: PURE. Turns a planner result (a dry run, nothing written) into what the share
// dialog shows: either a refusal sentence or the counts-only preview lines. No DB, no network.

import type { PublishPlanResult } from "@/features/sharing/lib/publishPlan";
import type { PreviewExtras } from "@/features/sharing/lib/previewExtras";
import { previewLines, REFUSAL_TEXT } from "@/features/sharing/lib/shareDialogText";

export type PreviewSummary =
  | { ok: false; text: string }
  | { ok: true; copyCount: number; lines: string[]; extras?: PreviewExtras };

/** copyCount 0 is still ok:true; the dialog uses it to keep Share switched off. */
export function summarizePlan(plan: PublishPlanResult): PreviewSummary {
  if (!plan.ok) return { ok: false, text: REFUSAL_TEXT[plan.reason] };
  return {
    ok: true,
    copyCount: plan.notes.length,
    lines: previewLines(plan.notes.length, plan.skipped),
  };
}
