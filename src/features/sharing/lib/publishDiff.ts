// src/features/sharing/lib/publishDiff.ts
//
// M8.0: PURE summary of "source vs copy" for one note, in COPY space. No DB, no network, no
// store (node-testable). The caller builds three block maps and this file turns the three-way
// diff into counts and a status the Changes screen can show.
//
//   theirs = the source note rewritten for the copy (what Publish would write)
//   mine   = the copy's blocks now
//   base   = the copy's blocks as last published, or null when that snapshot is gone
//
// With base === null nothing can be told apart from a real conflict, so every difference is
// reported as needing review (never guess; threeWayDiff.ts does the same).
//
// Direction: this is the PUBLISH direction (source into copy). Pull (8.5) will call it with
// theirs and mine swapped.

import {
  diffNoteRevisions,
  type BlockDiffResult,
  type BlockMap,
  type DiffClassification,
} from "@/features/notes/lib/threeWayDiff";

export type NoteChangeStatus =
  /** Blocks and note details match. Nothing to publish. */
  | "unchanged"
  /** Only the source changed. Publishing is automatic and safe. */
  | "source_only"
  /** Only the copy changed. Publishing would keep those edits. */
  | "copy_only"
  /** Both changed, and every difference can merge without a decision. */
  | "both_mergeable"
  /** At least one block needs a decision. */
  | "needs_review"
  /** Only the note's title, tags, frontmatter or position differ. */
  | "details_only";

export interface NoteDiffSummary {
  status: NoteChangeStatus;
  /** False when the base snapshot was missing: every difference is a review item. */
  hasBase: boolean;
  /** Blocks only the source changed or added: Publish applies them. */
  fromSource: number;
  /** Blocks only the copy changed, added or removed: Publish keeps them. */
  copyOnly: number;
  /** Blocks both sides changed differently. */
  conflicts: number;
  /** Blocks removed in the source but still in the copy (the choice is keep or remove). */
  removedInSource: number;
  /** Blocks the copy's author deleted but the source edited since. */
  copyDeletedSourceEdited: number;
  /** Block ids that need a decision (conflicts, removedInSource, copyDeletedSourceEdited). */
  reviewBlockIds: string[];
}

const SOURCE_SIDE: ReadonlySet<DiffClassification> = new Set<DiffClassification>(["pulled_theirs"]);

function isNew(r: BlockDiffResult): "source" | "copy" {
  return r.theirs !== undefined ? "source" : "copy";
}

/**
 * Counts what a three-way diff found. `detailsDiffer` is true when title, tags, frontmatter,
 * parent or position differ between the wanted copy and the copy now (decideCopyWrite's checks
 * other than content), so a note with identical blocks can still be listed.
 */
export function summarizeDiff(results: readonly BlockDiffResult[], hasBase: boolean, detailsDiffer: boolean): NoteDiffSummary {
  let fromSource = 0;
  let copyOnly = 0;
  let conflicts = 0;
  let removedInSource = 0;
  let copyDeletedSourceEdited = 0;
  const reviewBlockIds: string[] = [];

  for (const r of results) {
    const c = r.classification;
    if (SOURCE_SIDE.has(c)) {
      fromSource++;
    } else if (c === "added") {
      if (isNew(r) === "source") fromSource++;
      else copyOnly++;
    } else if (c === "kept_mine") {
      copyOnly++;
    } else if (c === "conflict") {
      conflicts++;
      reviewBlockIds.push(r.blockId);
    } else if (c === "source_deleted") {
      removedInSource++;
      reviewBlockIds.push(r.blockId);
    } else if (c === "mine_deleted_theirs_edited") {
      copyDeletedSourceEdited++;
      reviewBlockIds.push(r.blockId);
    }
    // "unchanged" never comes out of diffNoteRevisions, but counts as nothing if it does.
  }

  let status: NoteChangeStatus;
  if (reviewBlockIds.length > 0) status = "needs_review";
  else if (fromSource > 0 && copyOnly > 0) status = "both_mergeable";
  else if (fromSource > 0) status = "source_only";
  else if (copyOnly > 0) status = "copy_only";
  else status = detailsDiffer ? "details_only" : "unchanged";

  return {
    status,
    hasBase,
    fromSource,
    copyOnly,
    conflicts,
    removedInSource,
    copyDeletedSourceEdited,
    reviewBlockIds,
  };
}

/** Runs the diff and summarises it. `base` null means the base snapshot is gone. */
export function diffNoteForPublish(
  base: BlockMap | null,
  theirs: BlockMap,
  mine: BlockMap,
  detailsDiffer: boolean
): NoteDiffSummary {
  return summarizeDiff(diffNoteRevisions(base, theirs, mine), base !== null, detailsDiffer);
}

/** True when publishing this note would write something (source changes or details). */
export function wouldPublishChange(s: NoteDiffSummary): boolean {
  return s.fromSource > 0 || s.status === "details_only" || s.removedInSource > 0 || s.conflicts > 0 || s.copyDeletedSourceEdited > 0;
}

/** True when the copy has edits that a plain "overwrite" publish would destroy. */
export function copyHasOwnEdits(s: NoteDiffSummary): boolean {
  return s.copyOnly > 0 || s.conflicts > 0;
}
