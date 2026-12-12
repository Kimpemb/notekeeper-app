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
export const KEEP_MY_COPY = "Keep my copy";
export const KEEP_ALL = "Keep all";
export const MOVE_TO_TRASH = "Move to trash";
export const CLOSE_AND_TRASH = "Close it and move to trash";
export const REMOVED_HINT = "Keeping stops following that note. Move to trash can be undone from the trash.";
export const FIRST_CHECK_LINE = "This is the first check for this clone, so every difference is shown for you to decide.";
export const OPEN_IN_TAB = "Open in a tab. Close it to update.";
export const CLOSE_AND_APPLY = "Close it and apply";
export const CLOSE_AND_UPDATE = "Close open notes and update";
export const openNotesHint = (n: number): string => `${n === 1 ? "1 note is" : `${n} notes are`} open, so ${n === 1 ? "it" : "they"} would be skipped.`;
export const KEEP_MINE = "Keep mine";
export const TAKE_SOURCE = "Take the source's version";
export const APPLY_TO_NOTE = "Apply to this note";
export const CHOICE_LABEL = "One choice for this whole note";
export const KEEP_MINE_HINT = "Your version stays. Changes that don't overlap with yours are still taken from the source.";
export const TAKE_SOURCE_HINT = "Where you differ, the source's version replaces yours. A backup is taken first.";
export const STOP_FOLLOWING_NOTE = "Stop following this note";

export const listTitle = (handle: string | null): string => `Updates from ${from(handle)}`;
export const applyButton = (n: number): string => `Apply safe updates (${n})`;
export const stopConfirm = (handle: string | null): string =>
  `Stop following? Your notes stay exactly as they are. You won't see updates from ${from(handle)} for them.`;

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". A time in the future reads as "just now". */
function agoPhrase(now: number, then: number): string {
  const mins = Math.floor(Math.max(0, now - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${noun(mins, "minute", "minutes")} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${noun(hours, "hour", "hours")} ago`;
  return `${noun(Math.floor(hours / 24), "day", "days")} ago`;
}

export function checkedAgo(now: number, checkedAt: number | null): string {
  if (checkedAt === null) return "Not checked yet";
  return `Checked ${agoPhrase(now, checkedAt)}`;
}

/** The author's clock at push time as milliseconds, or null when it is missing or unreadable. */
export function toMillis(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const ms = typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * "Published 3 hours ago". DISPLAY ONLY: updated_at is the author's device clock at push time, so
 * it is never used for any decision. Hidden (null) when missing, unreadable, or in the future by
 * more than a few minutes (a skewed clock), so a wrong-looking time is never shown.
 */
export function publishedAgo(now: number, updatedAt: string | number | null | undefined): string | null {
  const ms = toMillis(updatedAt);
  if (ms === null || ms > now + CLOCK_SKEW_MS) return null;
  return `Published ${agoPhrase(now, ms)}`;
}

/** The chip's hover text: whichever of "Published ..." and "Checked ..." are known. */
export function chipTooltip(published: string | null, checked: string | null): string {
  return [published, checked].filter((x): x is string => !!x).join(" · ");
}

export const GROUP_NEW = "New in the source";
export const NEW_HINT = "New notes are added under the matching note in your copy. Nothing you already have is changed.";
export const addNewButton = (n: number): string => `Add ${noun(n, "new note", "new notes")}`;
export const ADD_FAILED = "Couldn't add the new notes. Check your connection and try again.";

export interface AddOutcomeText {
  added: number;
  /** New notes whose place in your notes is gone (the note they belong under was trashed or is no longer followed). */
  skippedNoParent: number;
  /** New notes that could not be saved or read. */
  failed: number;
}

/** The result of adding new notes, in plain lines. Empty parts are left out. */
export function addResultLines(o: AddOutcomeText): string[] {
  const lines: string[] = [];
  if (o.added > 0) lines.push(`Added ${noun(o.added, "new note", "new notes")}.`);
  else lines.push("No new notes were added.");
  if (o.skippedNoParent > 0) {
    lines.push(
      o.skippedNoParent === 1
        ? "1 new note skipped because the note it belongs under is not in your notes."
        : `${o.skippedNoParent} new notes skipped because the notes they belong under are not in your notes.`
    );
  }
  if (o.failed > 0) lines.push(`${noun(o.failed, "new note", "new notes")} could not be added.`);
  return lines;
}
export const GROUP_REMOVED = "Removed from the source";
export const GROUP_MOVED = "Moved in the source";
export const GROUP_DIFFERENT = "Different from the source";
export const DIFFERENT_HINT = "These are your own versions. Updates from the source never replace them without asking.";
export const NOTHING_TO_UPDATE_BUT_DIFFERENT = "Nothing to update. Your own differences are listed below.";
export const moreDifferences = (n: number): string => `and ${n} more`;
export const NOTHING_TO_UPDATE = "Nothing to update. Your notes match the source.";
export const LOADING_UPDATES = "Looking at what changed\u2026";
export const UPDATES_FAILED = "Couldn't load the changes. Try Check now.";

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
  /** Notes that needed a decision when the apply ran (they changed since the list was shown). */
  needsReview?: number;
  /** Notes whose save failed. */
  writeFailed?: number;
  /** Notes where the person chose "Keep mine" and nothing needed writing (T2.6). */
  keptMine?: number;
  /** Notes held back because their source text links to a new note that has not been added yet (T2.7a). */
  waitingForNew?: number;
}

/** The result of an apply, in plain lines. Empty parts are left out. */
export function resultLines(o: FollowOutcomeText): string[] {
  const lines: string[] = [];
  if (o.updated > 0) lines.push(`Updated ${noun(o.updated, "note", "notes")}.`);
  else if (!o.keptMine) lines.push("No notes were updated.");
  if (o.keptMine) lines.push(`Kept your version of ${noun(o.keptMine, "note", "notes")}.`);
  if (o.skippedOpen > 0) lines.push(`${noun(o.skippedOpen, "note", "notes")} skipped because ${o.skippedOpen === 1 ? "it is" : "they are"} open.`);
  if (o.skippedBusy > 0) lines.push(`${noun(o.skippedBusy, "note", "notes")} skipped because ${o.skippedBusy === 1 ? "it is" : "they are"} busy. Try again in a moment.`);
  if (o.mergeFailed > 0) lines.push(`${noun(o.mergeFailed, "note", "notes")} could not be merged and ${o.mergeFailed === 1 ? "was" : "were"} left as ${o.mergeFailed === 1 ? "it was" : "they were"}.`);
  if (o.needsReview) lines.push(`${noun(o.needsReview, "note needs", "notes need")} your decision and ${o.needsReview === 1 ? "was" : "were"} left as ${o.needsReview === 1 ? "it was" : "they were"}.`);
  if (o.waitingForNew) lines.push(`${noun(o.waitingForNew, "note", "notes")} will update after you add the new notes.`);
  if (o.writeFailed) lines.push(`${noun(o.writeFailed, "note", "notes")} could not be saved and ${o.writeFailed === 1 ? "was" : "were"} left as ${o.writeFailed === 1 ? "it was" : "they were"}.`);
  return lines;
}

export const APPLY_FAILED = "Couldn't update. Check your connection and try again.";
export const NO_SAFE_UPDATES = "No updates can be applied without a decision.";

export interface RemovedOutcomeText {
  kept: number;
  trashed: number;
  /** Notes skipped because another process is using them. */
  busy: number;
  /** Notes that could not be updated. */
  failed: number;
  /** Notes that were no longer in the removed list when the choice ran. */
  ignored: number;
}

/** The result of a choice about removed notes, in plain lines. Empty parts are left out. */
export function removedResultLines(o: RemovedOutcomeText): string[] {
  const lines: string[] = [];
  if (o.kept > 0) lines.push(`Kept ${noun(o.kept, "note", "notes")}. ${o.kept === 1 ? "It" : "They"} will not be checked again.`);
  if (o.trashed > 0) lines.push(`Moved ${noun(o.trashed, "note", "notes")} to the trash.`);
  if (o.busy > 0) lines.push(`${noun(o.busy, "note", "notes")} skipped because ${o.busy === 1 ? "it is" : "they are"} busy. Try again in a moment.`);
  if (o.failed > 0) lines.push(`${noun(o.failed, "note", "notes")} could not be updated and ${o.failed === 1 ? "was" : "were"} left as ${o.failed === 1 ? "it was" : "they were"}.`);
  if (lines.length === 0) lines.push("Nothing changed.");
  return lines;
}

export const REMOVED_FAILED = "Couldn't save your choice. Try again.";

export const STOP_FOLLOWING = "Stop following";
export const KEEP_FOLLOWING = "Keep following";
export const STOP_FAILED = "Couldn't stop following. Try again.";
/** The result of stopping, in plain lines. */
export const stoppedLine = (n: number): string => `Stopped following ${noun(n, "note", "notes")}. ${n === 1 ? "It is" : "They are"} unchanged.`;
