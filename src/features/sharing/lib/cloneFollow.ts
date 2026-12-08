// src/features/sharing/lib/cloneFollow.ts
//
// Note sharing Tier 2 (T2.1): the local clone_follow rows written when a clone is made. A row says
// "this cloned note follows that shared note, and this is the upstream version I last saw" (the
// base). No network, no store; the only dependency is a db with execute() (node:sqlite-testable).
// Never import the note store from here.
//
// A row is written only when the clone keeps its block ids (not regenerated) AND the shared note's
// revision is known. Otherwise the clone has no upstream tracking, as in cloneCore.ts.

import type { CloneNotePlan } from "@/features/sharing/lib/cloneCore";

export interface FollowDb {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface CloneFollowRow {
  noteId: string;
  cloneRootId: string;
  /** The shared copy's share root; null only when the caller does not know it. */
  shareRootId: string | null;
  sourceNoteId: string;
  sourceOwnerId: string;
  baseCopyRevision: number;
  baseTitle: string;
  baseContent: string;
  baseTags: string | null;
  baseFrontmatter: string | null;
}

export const INSERT_CLONE_FOLLOW_SQL = `INSERT OR REPLACE INTO clone_follow
  (note_id, clone_root_id, source_note_id, source_owner_id, base_copy_revision,
   base_title, base_content, base_tags, base_frontmatter, created_at, share_root_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`;

/** The follow row for one planned clone note, or null when this note is not tracked. Pure. */
export function followRowFor(
  note: CloneNotePlan,
  args: { cloneRootId: string; regenerated: boolean; shareRootId?: string | null }
): CloneFollowRow | null {
  if (args.regenerated) return null;
  if (note.forkBaseRevision === null) return null;
  return {
    noteId: note.newId,
    cloneRootId: args.cloneRootId,
    shareRootId: args.shareRootId ?? null,
    sourceNoteId: note.forkedFromNoteId,
    sourceOwnerId: note.forkedFromOwnerId,
    baseCopyRevision: note.forkBaseRevision,
    baseTitle: note.title,
    baseContent: note.content,
    baseTags: note.tags,
    baseFrontmatter: note.frontmatter,
  };
}

/** Writes the row for one cloned note (no-op for an untracked note). Returns true if written. */
export async function insertCloneFollow(
  db: FollowDb,
  note: CloneNotePlan,
  args: { cloneRootId: string; regenerated: boolean; shareRootId?: string | null; now?: number }
): Promise<boolean> {
  const r = followRowFor(note, args);
  if (!r) return false;
  await db.execute(INSERT_CLONE_FOLLOW_SQL, [
    r.noteId,
    r.cloneRootId,
    r.sourceNoteId,
    r.sourceOwnerId,
    r.baseCopyRevision,
    r.baseTitle,
    r.baseContent,
    r.baseTags,
    r.baseFrontmatter,
    args.now ?? Date.now(),
    r.shareRootId,
  ]);
  return true;
}
