// src/features/sharing/lib/publishWrite.ts
//
// M4.2b-3a: the PURE part of the copy writer. It decides, for one planned copy note, whether
// the writer must create it, update it, leave it alone, or skip it. No DB, no stores, no
// network (node-testable). The live writer (publishLive.ts) applies these decisions.
//
// "unchanged" matters: an update bumps the copy's revision and makes it push again, so a
// republish of an untouched source must write nothing.

export interface ExistingCopy {
  title: string;
  content: string;
  parent_id: string | null;
  sort_order: number;
  tags: string | null;
  frontmatter: string | null;
  deleted_at: number | null;
}

export interface WantedCopy {
  title: string;
  content: string;
  parentCopyId: string;
  sortOrder: number;
  tags: string | null;
  frontmatter: string | null;
}

export type CopyWriteDecision = "create" | "update" | "unchanged" | "in_trash";

export function decideCopyWrite(existing: ExistingCopy | null, want: WantedCopy): CopyWriteDecision {
  if (existing === null) return "create";
  if (existing.deleted_at !== null) return "in_trash";
  const same =
    existing.title === want.title &&
    existing.content === want.content &&
    existing.parent_id === want.parentCopyId &&
    existing.sort_order === want.sortOrder &&
    existing.tags === want.tags &&
    existing.frontmatter === want.frontmatter;
  return same ? "unchanged" : "update";
}

export interface WriteTally {
  created: number;
  updated: number;
  unchanged: number;
  /** Copy note ids not written because the note is open or locked; the next publish retries. */
  skippedBusy: string[];
  /** Copy note ids not written because the copy is in the trash. */
  skippedTrash: string[];
}

export function emptyTally(): WriteTally {
  return { created: 0, updated: 0, unchanged: 0, skippedBusy: [], skippedTrash: [] };
}
