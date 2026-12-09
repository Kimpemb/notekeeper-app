// src/features/sharing/lib/followRebase.ts
//
// Tier 2 (T2.5): moves a followed note's base up to "theirs" after an update (spec 3 and 4.9).
// Two statements: the local clone_follow row (never synced) and notes.fork_base_revision (the
// synced column, kept equal to base_copy_revision). The only dependency is a db with execute(),
// so it runs on node:sqlite in tests. No store, no network.

import type { FollowDb } from "@/features/sharing/lib/cloneFollow";
import type { FollowBase } from "@/features/sharing/lib/followMerge";

/** last_applied_at is only moved when the note was written (COALESCE keeps it otherwise). */
export const REBASE_FOLLOW_SQL =
  `UPDATE clone_follow
      SET base_content = $1, base_title = $2, base_tags = $3, base_frontmatter = $4,
          base_copy_revision = $5, seen_parent_id = $6, last_applied_at = COALESCE($7, last_applied_at)
    WHERE note_id = $8`;

export const SET_FORK_REVISION_SQL = `UPDATE notes SET fork_base_revision = $1 WHERE id = $2`;

export async function rebaseFollow(db: FollowDb, noteId: string, base: FollowBase, appliedAt: number | null): Promise<void> {
  await db.execute(REBASE_FOLLOW_SQL, [
    base.baseContent,
    base.baseTitle,
    base.baseTags,
    base.baseFrontmatter,
    base.baseCopyRevision,
    base.seenParentId,
    appliedAt,
    noteId,
  ]);
  await db.execute(SET_FORK_REVISION_SQL, [base.forkBaseRevision, noteId]);
}
