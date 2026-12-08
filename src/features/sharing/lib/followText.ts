// src/features/sharing/lib/followText.ts
//
// Tier 2 (T2.2): all wording for following a source (spec 5.3 and 4.4). PURE strings, no imports of
// the app. Separate from the publish wording on purpose. The screen words win over internal names.

import type { NoteChangeStatus, NoteDiffSummary } from "@/features/sharing/lib/publishDiff";

export const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const from = (handle: string | null): string => (handle ? `@${handle.replace(/^@/, "")}` : "the source");

export type ChipState = "up_to_date" | "updates" | "paused" | "untracked";

/** The editor header chip. `count` is the number of updates (changed + new + removed). */
export function chipText(handle: string | null, state: ChipState, count = 0): string {
  switch (state) {
    case "up_to_date":
      return `From ${from(handle)} · Up to date`;
    case "updates":
      return `From ${from(handle)} · ${noun(count, "update", "updates")}`;
    case "paused":
      return `From ${from(handle)} · Source unavailable`;
    case "untracked":
      return `Cloned from ${from(handle)}`;
  }
}

export const DOT_TOOLTIP = "Updated in the source";
export const CHECK_NOW = "Check now";
export const COULDNT_CHECK = "Couldn't check";
export const PAUSED_LINE = "The source isn't shared with you right now. Your notes are unchanged.";
export const REMOVED_ROW = "Removed from the source. Your copy is kept.";
export const MOVED_ROW = "Moved in the source";
export const EDITED_BY_YOU = "You've edited this";
export const FIRST_CHECK_LINE = "This is the first check for this clone, so every difference is shown for you to decide.";
export const OPEN_IN_TAB = "Open in a tab. Close it to update.";
export const KEEP_MINE = "Keep mine";
export const TAKE_SOURCE = "Take the source's version";
export const STOP_FOLLOWING_NOTE = "Stop following this note";

export const listTitle = (handle: string | null): string => `Updates from ${from(handle)}`;
export const applyButton = (n: number): string => `Apply safe updates (${n})`;
export const stopConfirm = (handle: string | null): string =>
  `Stop following? Your notes stay exactly as they are. You won't see updates from ${from(handle)} for them.`;

export function checkedAgo(now: number, checkedAt: number | null): string {
  if (checkedAt === null) return "Not checked yet";
  const mins = Math.floor(Math.max(0, now - checkedAt) / 60000);
  if (mins < 1) return "Checked just now";
  if (mins < 60) return `Checked ${noun(mins, "minute", "minutes")} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Checked ${noun(hours, "hour", "hours")} ago`;
  return `Checked ${noun(Math.floor(hours / 24), "day", "days")} ago`;
}

/** Group heading / row label per diff status (spec 4.4 table). */
export function statusLabel(status: NoteChangeStatus): string {
  switch (status) {
    case "unchanged":
      return "Up to date";
    case "source_only":
      return "Updated in the source";
    case "copy_only":
      return "You changed this";
    case "both_mergeable":
      return "Changed in both places";
    case "needs_review":
      return "Needs your decision";
    case "details_only":
      return "Title or tags changed";
  }
}

/** One quiet line under a row: what changed, in blocks. */
export function summaryLine(s: NoteDiffSummary): string {
  const parts: string[] = [];
  if (s.fromSource > 0) parts.push(`${noun(s.fromSource, "block", "blocks")} changed in the source`);
  if (s.copyOnly > 0) parts.push(`${noun(s.copyOnly, "block", "blocks")} changed by you`);
  const decisions = s.conflicts + s.removedInSource + s.copyDeletedSourceEdited;
  if (decisions > 0) parts.push(`${noun(decisions, "block needs", "blocks need")} your decision`);
  if (parts.length === 0) return s.status === "details_only" ? "Title or tags changed" : "Up to date";
  return parts.join(" · ");
}

export interface FollowOutcomeText {
  updated: number;
  skippedOpen: number;
  skippedBusy: number;
  mergeFailed: number;
}

/** The result of an apply, in plain lines. Empty parts are left out. */
export function resultLines(o: FollowOutcomeText): string[] {
  const lines: string[] = [];
  lines.push(o.updated > 0 ? `Updated ${noun(o.updated, "note", "notes")}.` : "No notes were updated.");
  if (o.skippedOpen > 0) lines.push(`${noun(o.skippedOpen, "note", "notes")} skipped because ${o.skippedOpen === 1 ? "it is" : "they are"} open.`);
  if (o.skippedBusy > 0) lines.push(`${noun(o.skippedBusy, "note", "notes")} skipped because ${o.skippedBusy === 1 ? "it is" : "they are"} busy. Try again in a moment.`);
  if (o.mergeFailed > 0) lines.push(`${noun(o.mergeFailed, "note", "notes")} could not be merged and ${o.mergeFailed === 1 ? "was" : "were"} left as ${o.mergeFailed === 1 ? "it was" : "they were"}.`);
  return lines;
}
