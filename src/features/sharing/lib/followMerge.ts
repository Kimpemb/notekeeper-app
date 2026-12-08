// src/features/sharing/lib/followMerge.ts
//
// Tier 2 (T2.2): PURE merge and rebase for a followed clone. Spec sections 3 and 4.9.
// No DB, no network, no store (node-testable).

import { mergeCopyContent, type MergeResult } from "@/features/sharing/lib/publishSelectedCore";
import type { BlockDiffResult } from "@/features/notes/lib/threeWayDiff";

/**
 * Merges the copy (theirs) into the clone (mine). Upstream-only and new blocks are applied, the
 * cloner's own blocks are kept, and every block needing a decision gets the same answer:
 * `takeSource` false keeps the clone's version (the default), true takes the copy's.
 */
export function mergeFollow(
  mineContent: string,
  theirsContent: string,
  results: BlockDiffResult[],
  takeSource: boolean
): MergeResult {
  return mergeCopyContent(mineContent, theirsContent, results, takeSource);
}

/** What the copy looked like when it was last seen, IN THE CLONE'S ID SPACE. */
export interface SeenCopy {
  content: string;
  title: string;
  tags: string | null;
  frontmatter: string | null;
  /** The copy's revision just seen. */
  revision: number | null;
  parentId: string | null;
}

/** The values to store after an update (and to write to notes.fork_base_revision). */
export interface FollowBase {
  baseContent: string;
  baseTitle: string;
  baseTags: string | null;
  baseFrontmatter: string | null;
  baseCopyRevision: number;
  /** Equal to baseCopyRevision: the synced column follows the local one. */
  forkBaseRevision: number;
  seenParentId: string | null;
}

/**
 * The rebase rule (spec section 3): after an update, applied or not, base := theirs, the upstream
 * version just seen. "Keep mine" is remembered because mine then differs from base alone. Returns
 * null when the revision is unknown: a base without a revision cannot be compared, so keep the old one.
 */
export function nextBase(seen: SeenCopy): FollowBase | null {
  if (seen.revision === null) return null;
  return {
    baseContent: seen.content,
    baseTitle: seen.title,
    baseTags: seen.tags,
    baseFrontmatter: seen.frontmatter,
    baseCopyRevision: seen.revision,
    forkBaseRevision: seen.revision,
    seenParentId: seen.parentId,
  };
}
