// src/features/sharing/lib/publishPlan.ts
//
// M4.2a: PURE planner for "Publish all". No DB, no network, no store, no supabaseClient
// import (node-testable). Given the author's notes and what was published before, it says
// exactly which copy notes must exist, with what content, under which parents. The live
// writer (4.2b) applies the plan; this file decides nothing about the world.
//
// Rules (they mirror the server's share_note rules, so a plan never asks for a tree the
// server would refuse):
//   - a note is copied only if source_type is exactly 'note', it is not AI-excluded and not
//     trashed (decisions 161/186, SC3, SC8)
//   - an ineligible note is skipped together with everything below it
//   - a note whose content is not valid JSON is skipped the same way
//   - the root must be eligible, must not be a copy, and must not sit inside the container
//   - copy ids come from `existingLinks` (a republish updates the same copies) or are new
//   - the plan lists parents before children, so inserts satisfy the parent rule on the server

import {
  buildBlockIdMap,
  collectSourceBlockIds,
  rewriteForCopy,
  type CopyStats,
} from "@/features/sharing/lib/copyContent";

export const PUBLISHED_CONTAINER_TITLE = "Published";
export const MAX_SHARE_NOTES = 1000;

export interface SourceNote {
  id: string;
  title: string;
  content: string;
  parent_id: string | null;
  sort_order: number;
  tags: string | null;
  frontmatter: string | null;
  source_type: string;
  rag_excluded: number;
  deleted_at: number | null;
}

export interface PublishInput {
  rootId: string;
  /** Every note of the vault (the planner walks the subtree itself). Trashed ones included. */
  vault: readonly SourceNote[];
  /** The "Published" container's note id, or null when it does not exist yet. */
  containerId: string | null;
  /** Source note id -> copy note id, from earlier publishes (all shares of this author). */
  existingLinks: ReadonlyMap<string, string>;
  /** Source note id -> root copy id of the share its copy belongs to (F93 guard). Optional. */
  linkRoots?: ReadonlyMap<string, string>;
  /** Source block id -> copy block id, from earlier publishes. */
  knownBlocks: ReadonlyMap<string, string>;
  newId: () => string;
}

export interface BlockRow {
  copyNoteId: string;
  sourceBlockId: string;
  copyBlockId: string;
}

export type SkipReason = "not_a_text_note" | "ai_excluded" | "in_trash" | "unreadable_content";

export interface SkippedNote {
  id: string;
  title: string;
  reason: SkipReason;
  /** True for the note that failed the test, false for notes skipped only because an ancestor was. */
  direct: boolean;
}

export interface CopyNotePlan {
  sourceId: string;
  copyId: string;
  title: string;
  /** Rewritten content (copyContent). The writer still has to compute plaintext. */
  content: string;
  /** Copy id of the parent: the container for the root, else the parent's copy. */
  parentCopyId: string;
  sortOrder: number;
  tags: string | null;
  frontmatter: string | null;
  /** False when the source note already had a copy. */
  isNew: boolean;
}

export type PublishRefusal =
  | "root_missing"
  | "root_in_trash"
  | "root_not_a_text_note"
  | "root_ai_excluded"
  | "root_unreadable_content"
  | "root_is_a_copy"
  | "root_inside_published"
  | "too_many_notes"
  | "overlaps_other_share";

export type PublishPlanResult =
  | { ok: false; reason: PublishRefusal }
  | {
      ok: true;
      rootCopyId: string;
      container: { id: string; create: boolean; title: string };
      /** Parents before children. */
      notes: CopyNotePlan[];
      skipped: SkippedNote[];
      /** Tree-wide source block id -> copy block id for exactly the blocks in this plan. */
      blockMap: Map<string, string>;
      /** The same map as rows for publish_block_map: one per block, under the copy note that holds it. */
      blockRows: BlockRow[];
      /** Earlier copies of notes still under the root that the plan no longer includes (now
       *  excluded, trashed, unreadable). A note moved out of the tree is not seen here: the writer
       *  finds those by comparing the share's stored links with this plan (4.4). */
      orphanedLinks: { sourceId: string; copyId: string }[];
      stats: CopyStats;
    };

function skipReason(n: SourceNote): SkipReason | null {
  if (n.deleted_at !== null) return "in_trash";
  if (n.source_type !== "note") return "not_a_text_note";
  if (n.rag_excluded !== 0) return "ai_excluded";
  try {
    JSON.parse(n.content);
  } catch {
    return "unreadable_content";
  }
  return null;
}

const ROOT_REFUSAL: Record<SkipReason, PublishRefusal> = {
  in_trash: "root_in_trash",
  not_a_text_note: "root_not_a_text_note",
  ai_excluded: "root_ai_excluded",
  unreadable_content: "root_unreadable_content",
};

function addStats(into: CopyStats, s: CopyStats): void {
  for (const k of Object.keys(into) as (keyof CopyStats)[]) into[k] += s[k];
}

export function planPublish(input: PublishInput): PublishPlanResult {
  const byId = new Map<string, SourceNote>();
  const children = new Map<string, SourceNote[]>();
  for (const n of input.vault) {
    byId.set(n.id, n);
    if (n.parent_id !== null) {
      const list = children.get(n.parent_id);
      if (list) list.push(n);
      else children.set(n.parent_id, [n]);
    }
  }

  const root = byId.get(input.rootId);
  if (!root) return { ok: false, reason: "root_missing" };

  const copyIds = new Set(input.existingLinks.values());
  if (copyIds.has(root.id)) return { ok: false, reason: "root_is_a_copy" };

  // A note inside the container (at any depth) is part of a published copy.
  if (input.containerId !== null) {
    const seen = new Set<string>();
    let cur: string | null = root.id;
    while (cur !== null && !seen.has(cur)) {
      if (cur === input.containerId) return { ok: false, reason: "root_inside_published" };
      seen.add(cur);
      cur = byId.get(cur)?.parent_id ?? null;
    }
  }

  const rootProblem = skipReason(root);
  if (rootProblem !== null) return { ok: false, reason: ROOT_REFUSAL[rootProblem] };

  // Walk the subtree, parents first, siblings in sort order. A visited set guards against a
  // parent_id cycle in bad data.
  const included: SourceNote[] = [];
  const skipped: SkippedNote[] = [];
  const seen = new Set<string>([root.id]);
  let level: SourceNote[] = [root];
  included.push(root);
  while (level.length > 0) {
    const next: SourceNote[] = [];
    for (const parent of level) {
      const kids = [...(children.get(parent.id) ?? [])].sort(
        (a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1)
      );
      for (const kid of kids) {
        if (seen.has(kid.id)) continue;
        seen.add(kid.id);
        const why = skipReason(kid);
        if (why !== null) {
          skipped.push({ id: kid.id, title: kid.title, reason: why, direct: true });
          markSubtreeSkipped(kid, why, children, seen, skipped);
          continue;
        }
        included.push(kid);
        next.push(kid);
      }
    }
    level = next;
  }

  if (included.length > MAX_SHARE_NOTES) return { ok: false, reason: "too_many_notes" };

  // A note belongs to one share only. If a note in this tree already has a copy in a different
  // share, publishing would move that copy out of its share (F93). Refuse instead.
  if (input.linkRoots) {
    const ownShare = input.existingLinks.get(root.id);
    for (const n of included) {
      const shareOfN = input.linkRoots.get(n.id);
      if (shareOfN !== undefined && shareOfN !== ownShare) {
        return { ok: false, reason: "overlaps_other_share" };
      }
    }
  }

  // Copy ids, then the two maps copyContent needs.
  const noteIdMap = new Map<string, string>();
  for (const n of included) noteIdMap.set(n.id, input.existingLinks.get(n.id) ?? input.newId());

  const blockMap = buildBlockIdMap(
    included.map((n) => n.content),
    input.knownBlocks,
    input.newId
  );

  const container =
    input.containerId !== null
      ? { id: input.containerId, create: false, title: PUBLISHED_CONTAINER_TITLE }
      : { id: input.newId(), create: true, title: PUBLISHED_CONTAINER_TITLE };

  const stats: CopyStats = {
    blocksRemapped: 0,
    noteLinksRemapped: 0,
    noteLinksFlattened: 0,
    childBlocksRemapped: 0,
    childBlocksDropped: 0,
    blockRefsKept: 0,
    blockRefsReplaced: 0,
    imagesReplaced: 0,
    attachmentsReplaced: 0,
    queriesReplaced: 0,
    calendarLinksCleared: 0,
  };

  const notes: CopyNotePlan[] = included.map((n) => {
    const r = rewriteForCopy(n.content, { noteIdMap, blockIdMap: blockMap });
    addStats(stats, r.stats);
    const isRoot = n.id === root.id;
    return {
      sourceId: n.id,
      copyId: noteIdMap.get(n.id) as string,
      title: n.title,
      content: r.content,
      parentCopyId: isRoot ? container.id : (noteIdMap.get(n.parent_id as string) as string),
      sortOrder: isRoot ? 0 : n.sort_order,
      tags: n.tags,
      frontmatter: n.frontmatter,
      isNew: !input.existingLinks.has(n.id),
    };
  });

  const blockRows: BlockRow[] = [];
  for (const n of included) {
    const copyNoteId = noteIdMap.get(n.id) as string;
    const done = new Set<string>();
    for (const sourceBlockId of collectSourceBlockIds(n.content)) {
      if (done.has(sourceBlockId)) continue;
      done.add(sourceBlockId);
      blockRows.push({ copyNoteId, sourceBlockId, copyBlockId: blockMap.get(sourceBlockId) as string });
    }
  }

  // Earlier copies of notes in this subtree (by walking everything under the root, including
  // skipped notes) that the plan no longer includes.
  const subtree = new Set<string>(seen);
  const orphanedLinks: { sourceId: string; copyId: string }[] = [];
  for (const [src, copy] of input.existingLinks) {
    if (subtree.has(src) && !noteIdMap.has(src)) orphanedLinks.push({ sourceId: src, copyId: copy });
  }

  return {
    ok: true,
    rootCopyId: noteIdMap.get(root.id) as string,
    container,
    notes,
    skipped,
    blockMap,
    blockRows,
    orphanedLinks,
    stats,
  };
}

function markSubtreeSkipped(
  top: SourceNote,
  reason: SkipReason,
  children: ReadonlyMap<string, SourceNote[]>,
  seen: Set<string>,
  skipped: SkippedNote[]
): void {
  const stack: SourceNote[] = [top];
  while (stack.length > 0) {
    const cur = stack.pop() as SourceNote;
    for (const kid of children.get(cur.id) ?? []) {
      if (seen.has(kid.id)) continue;
      seen.add(kid.id);
      skipped.push({ id: kid.id, title: kid.title, reason, direct: false });
      stack.push(kid);
    }
  }
}
