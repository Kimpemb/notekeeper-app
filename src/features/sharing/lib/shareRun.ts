// src/features/sharing/lib/shareRun.ts
//
// M5 slice 5.4c: PURE. Two decisions for the share dialog: when the Share button is on, and
// which screen a finished publishAndShare run leads to. No DB, no network. Type-only imports.

import type { PublishShareOutcome } from "@/features/sharing/lib/publishShare";
import type { PreviewSummary } from "@/features/sharing/lib/sharePreview";
import { failureText, successLines } from "@/features/sharing/lib/shareDialogText";

export type ShareButtonState = { enabled: true } | { enabled: false; hint: string | null };

/**
 * The Share button. At least one person, or one ticked team, is required (decision D-C, widened
 * in M9-E). Preview problems are already shown as their own sentence, so they switch the button
 * off without a second hint. teamsOffered: the form shows a team list, so the hint mentions it.
 */
export function shareButtonState(input: {
  peopleCount: number;
  teamCount?: number;
  teamsOffered?: boolean;
  preview: PreviewSummary | null;
  lookupBusy: boolean;
}): ShareButtonState {
  const { peopleCount, preview, lookupBusy } = input;
  const teamCount = input.teamCount ?? 0;
  if (preview === null || lookupBusy) return { enabled: false, hint: null };
  if (!preview.ok || preview.copyCount === 0) return { enabled: false, hint: null };
  if (peopleCount === 0 && teamCount === 0) {
    return {
      enabled: false,
      hint: input.teamsOffered
        ? "Add at least one person, or tick a team, to share with."
        : "Add at least one person to share with.",
    };
  }
  return { enabled: true };
}

export type RunScreen = { kind: "done"; lines: string[] } | { kind: "failed"; text: string };

/** The screen for a finished run. isRepublish: the share already existed before this run. */
export function runScreen(
  outcome: PublishShareOutcome,
  opts: {
    isRepublish: boolean;
    addingPeople?: boolean;
    /** M9-E: teams the share reaches, and a line per team that could not be added. */
    teamNames?: readonly string[];
    teamFailures?: readonly string[];
  }
): RunScreen {
  if (outcome.ok) {
    return {
      kind: "done",
      lines: successLines({
        notes: outcome.share.notes,
        grantsTotal: outcome.share.grantsTotal,
        mirrorSynced: outcome.mirrorSynced,
        unflushedCount: outcome.unflushed.length,
        incomplete: outcome.published.incomplete,
        teamNames: opts.teamNames,
        teamFailures: opts.teamFailures,
      }),
    };
  }
  if (outcome.reason === "push_incomplete") {
    return { kind: "failed", text: failureText({ reason: "push_incomplete", notSent: outcome.notSent }, opts) };
  }
  if (outcome.reason === "share_failed") {
    return { kind: "failed", text: failureText({ reason: "share_failed", error: outcome.error }, opts) };
  }
  return { kind: "failed", text: failureText({ reason: outcome.reason }, opts) };
}
