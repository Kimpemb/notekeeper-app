// src/features/sharing/lib/cloneCore.ts
//
// M7: PURE planning for "Clone to my vault". No DB, no network, no store (node-testable).
//
// A clone is a fresh note tree in the reader's own vault, made from a shared copy:
//   - new note ids and new tree positions (the clone's root goes to the top level)
//   - internal links, sub-pages and block references are remapped to the new ids
//   - links to shared notes outside the cloned part become plain text (rewriteForCopy)
//   - block ids are KEPT, so a later tier can follow the author's updates, unless any of them
//     already exists in the reader's vault (cloned before, or the reader is the author). Then ALL
//     block ids of the clone are regenerated and the clone has no upstream tracking.
//
// Encoding of "no upstream tracking": fork_base_revision is null. forked_from_note_id and
// forked_from_owner_id are always set (they say where the clone came from).

import {
  buildBlockIdMap,
  collectSourceBlockIds,
  rewriteForCopy,
} from "@/features/sharing/lib/copyContent";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";

export const MAX_CLONE_NOTES = 1000;

/** One shared note as the clone loader returns it. */
export interface CloneSourceNote {
  id: string;
  title: string;
  content: string;
  parent_id: string | null;
  sort_order: number;
  tags: string | null;
  frontmatter: string | null;
  /** The copy's hosted revision, or null when unknown. */
  revision: number | null;
  owner_id: string;
}

export interface CloneNotePlan {
  newId: string;
  sourceId: string;
  title: string;
  content: string;
  /** New id of the parent, or null for the clone's root (top level of the vault). */
  parentNewId: string | null;
  /** null = append at the end of the top level (the root only). */
  sortOrder: number | null;
  tags: string | null;
  frontmatter: string | null;
  forkedFromNoteId: string;
  forkedFromOwnerId: string;
  /** null when the clone has no upstream tracking. */
  forkBaseRevision: number | null;
}

export type ClonePlanResult =
  | {
      ok: true;
      notes: CloneNotePlan[];
      /** True when block ids were regenerated: no upstream tracking. */
      regenerated: boolean;
      /** New id of the clone's root. */
      rootNewId: string;
    }
  | { ok: false; reason: "root_missing" | "too_many_notes" | "bad_content"; noteId?: string };

/** Ids of `id` and everything under it in the shared tree, parents before children. Empty if absent. */
export function subtreeIds(tree: TreeNode | null, id: string): string[] {
  if (!tree) return [];
  const find = (n: TreeNode): TreeNode | null => {
    if (n.id === id) return n;
    for (const c of n.children) {
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  };
  const top = find(tree);
  if (!top) return [];
  const out: string[] = [];
  const queue: TreeNode[] = [top];
  while (queue.length > 0) {
    const n = queue.shift() as TreeNode;
    out.push(n.id);
    queue.push(...n.children);
  }
  return out;
}

/** Every block id (of target types) found in these notes. Invalid JSON is skipped here and fails in planClone. */
export function collectCloneBlockIds(notes: readonly CloneSourceNote[]): string[] {
  const ids = new Set<string>();
  for (const n of notes) {
    try {
      for (const id of collectSourceBlockIds(n.content)) ids.add(id);
    } catch {
      // planClone reports it
    }
  }
  return Array.from(ids);
}

export interface ClonePlanInput {
  /** The shared note being cloned (the top of the clone). */
  rootId: string;
  /** At least the notes of rootId's subtree (extra notes are ignored). */
  notes: readonly CloneSourceNote[];
  /** Block ids that already exist in the reader's vault. */
  takenBlockIds: ReadonlySet<string>;
  newNoteId: () => string;
  newBlockId: () => string;
}

export function planClone(input: ClonePlanInput): ClonePlanResult {
  const byId = new Map(input.notes.map((n) => [n.id, n]));
  const root = byId.get(input.rootId);
  if (!root) return { ok: false, reason: "root_missing" };

  const children = new Map<string, CloneSourceNote[]>();
  for (const n of input.notes) {
    if (n.parent_id === null) continue;
    const list = children.get(n.parent_id) ?? [];
    list.push(n);
    children.set(n.parent_id, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1));
  }

  // Parents before children.
  const ordered: CloneSourceNote[] = [];
  const seen = new Set<string>();
  const queue: CloneSourceNote[] = [root];
  while (queue.length > 0) {
    const n = queue.shift() as CloneSourceNote;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    ordered.push(n);
    queue.push(...(children.get(n.id) ?? []));
  }
  if (ordered.length > MAX_CLONE_NOTES) return { ok: false, reason: "too_many_notes" };

  const noteIdMap = new Map<string, string>();
  for (const n of ordered) noteIdMap.set(n.id, input.newNoteId());

  let blockMap: Map<string, string>;
  let regenerated = false;
  try {
    const all = collectCloneBlockIds(ordered);
    regenerated = all.some((id) => input.takenBlockIds.has(id));
    const known = regenerated ? new Map<string, string>() : new Map(all.map((id) => [id, id]));
    blockMap = buildBlockIdMap(
      ordered.map((n) => n.content),
      known,
      input.newBlockId
    );
  } catch {
    return { ok: false, reason: "bad_content" };
  }

  const notes: CloneNotePlan[] = [];
  for (const n of ordered) {
    let content: string;
    try {
      content = rewriteForCopy(n.content, { noteIdMap, blockIdMap: blockMap }).content;
    } catch {
      return { ok: false, reason: "bad_content", noteId: n.id };
    }
    const isRoot = n.id === root.id;
    notes.push({
      newId: noteIdMap.get(n.id) as string,
      sourceId: n.id,
      title: n.title,
      content,
      parentNewId: isRoot ? null : (noteIdMap.get(n.parent_id as string) ?? null),
      sortOrder: isRoot ? null : n.sort_order,
      tags: n.tags,
      frontmatter: n.frontmatter,
      forkedFromNoteId: n.id,
      forkedFromOwnerId: n.owner_id,
      forkBaseRevision: regenerated ? null : n.revision,
    });
  }

  return { ok: true, notes, regenerated, rootNewId: noteIdMap.get(root.id) as string };
}
