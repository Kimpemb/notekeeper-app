// src/features/sharing/lib/followAddCore.ts
//
// Tier 2 (T2.7a): PURE planning for "Add N new notes" (spec 4.5). Takes the new copies the author
// published and the follow rows already in the reader's vault, and says which clone notes to
// create, where, with which ids. No DB, no network, no store (node-testable).
//
// Rules:
//   - Clone note ids are allocated for ALL new notes first, so links between new notes (and from
//     new notes to notes already cloned) are remapped, not flattened.
//   - A new note goes under the clone of its parent. A parent that is not in the vault (trashed
//     or never cloned) or is no longer followed means the note is skipped, and so is everything
//     under it. Skipped notes are reported, never guessed.
//   - Block ids are kept so the note can be followed. If any block id of a note already exists in
//     the vault, that note's block ids are all regenerated and it gets no follow row (the same
//     double-clone rule as cloneCore.ts, applied per note).
//   - Position is not taken from upstream: each note is appended at the end of its parent, in the
//     author's order, so the cloner's own order is never disturbed.

import { buildBlockIdMap, collectSourceBlockIds, rewriteForCopy } from "@/features/sharing/lib/copyContent";
import type { CloneNotePlan, CloneSourceNote } from "@/features/sharing/lib/cloneCore";
import type { FollowState } from "@/features/sharing/lib/followCore";

/** What the planner needs to know about a follow row whose clone note is in the vault. */
export interface AddRowInfo {
  noteId: string;
  sourceNoteId: string;
  cloneRootId: string;
  state: FollowState;
}

export interface AddNotePlan extends CloneNotePlan {
  cloneRootId: string;
  /** True when this note's block ids were regenerated: it gets no follow row. */
  regenerated: boolean;
}

export type AddSkipReason = "no_parent" | "bad_content";

export interface PlanAddInput {
  /** The new copies as fetched, in any order. */
  notes: readonly CloneSourceNote[];
  /** Follow rows of notes that are in the vault now (not trashed). */
  rows: readonly AddRowInfo[];
  /** Block ids that already exist in the reader's vault. */
  takenBlockIds: ReadonlySet<string>;
  newNoteId: () => string;
  newBlockId: () => string;
}

export interface PlanAddResult {
  /** Parents before children. */
  adds: AddNotePlan[];
  skipped: Array<{ copyId: string; reason: AddSkipReason }>;
}

const bySortThenId = (a: CloneSourceNote, b: CloneSourceNote): number => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1);

// ── Note and block references in a note's content ───────────────────────────────────────────────

export interface ContentRefs {
  /** Note ids the content points at: note links, sub-pages, pdf links, block references. */
  noteIds: string[];
  /** Block references, with the note they point into. */
  blockRefs: Array<{ noteId: string; blockId: string }>;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function attr(node: { [k: string]: Json }, key: string): string {
  const attrs = node.attrs;
  if (attrs === null || typeof attrs !== "object" || Array.isArray(attrs)) return "";
  const v = (attrs as { [k: string]: Json })[key];
  return typeof v === "string" ? v : "";
}

function walkRefs(node: Json, out: ContentRefs): void {
  if (Array.isArray(node)) {
    for (const n of node) walkRefs(n, out);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const type = typeof node.type === "string" ? node.type : "";
  if (type === "noteLink") {
    const id = attr(node, "id");
    if (id !== "") out.noteIds.push(id);
  } else if (type === "subPage" || type === "pdfLink") {
    const id = attr(node, "noteId");
    if (id !== "") out.noteIds.push(id);
  } else if (type === "blockRef") {
    const noteId = attr(node, "sourceNoteId");
    const blockId = attr(node, "blockId");
    if (noteId !== "") out.noteIds.push(noteId);
    if (noteId !== "" && blockId !== "") out.blockRefs.push({ noteId, blockId });
  }
  if (node.content !== undefined) walkRefs(node.content, out);
}

/** Every note a content points at. Throws on invalid JSON, like the other content helpers. */
export function collectContentRefs(contentJson: string): ContentRefs {
  const out: ContentRefs = { noteIds: [], blockRefs: [] };
  walkRefs(JSON.parse(contentJson) as Json, out);
  return out;
}

/**
 * True when the content points at any of `ids`. Never throws: unreadable content points at nothing.
 * Used to hold back an update whose source text links to a new note that has not been added yet,
 * because the link would be dropped (the note has no clone id to remap to) and then be lost for good.
 */
export function referencesAny(contentJson: string, ids: ReadonlySet<string>): boolean {
  if (ids.size === 0) return false;
  try {
    return collectContentRefs(contentJson).noteIds.some((id) => ids.has(id));
  } catch {
    return false;
  }
}

// ── The plan ────────────────────────────────────────────────────────────────────────────────────

export function planAddNotes(input: PlanAddInput): PlanAddResult {
  const rowByCopy = new Map(input.rows.map((r) => [r.sourceNoteId, r]));
  const fetched = new Map(input.notes.map((n) => [n.id, n]));

  const kids = new Map<string, CloneSourceNote[]>();
  for (const n of input.notes) {
    if (n.parent_id === null) continue;
    const list = kids.get(n.parent_id) ?? [];
    list.push(n);
    kids.set(n.parent_id, list);
  }
  for (const list of kids.values()) list.sort(bySortThenId);

  // Parents before children. Only notes under a live, followed clone note are reachable; anything
  // else (parent trashed or not followed, parent not fetched, unreadable content) is skipped.
  const skipped: PlanAddResult["skipped"] = [];
  const ordered: CloneSourceNote[] = [];
  const blockIds = new Map<string, string[]>();
  const rootOf = new Map<string, string>(); // new copy id -> clone root id
  const queue: CloneSourceNote[] = input.notes
    .filter((n) => {
      const parentRow = n.parent_id === null ? undefined : rowByCopy.get(n.parent_id);
      if (!parentRow || parentRow.state === "stopped") return false;
      rootOf.set(n.id, parentRow.cloneRootId);
      return true;
    })
    .sort(bySortThenId);
  const reached = new Set<string>();
  while (queue.length > 0) {
    const n = queue.shift() as CloneSourceNote;
    if (reached.has(n.id)) continue;
    reached.add(n.id);
    let ids: string[];
    try {
      ids = collectSourceBlockIds(n.content);
    } catch {
      skipped.push({ copyId: n.id, reason: "bad_content" });
      continue; // what is under it is skipped too (below)
    }
    blockIds.set(n.id, ids);
    ordered.push(n);
    for (const kid of kids.get(n.id) ?? []) {
      rootOf.set(kid.id, rootOf.get(n.id) as string);
      queue.push(kid);
    }
  }
  const badIds = new Set(skipped.map((s) => s.copyId));
  for (const n of input.notes) {
    if (!reached.has(n.id) && !badIds.has(n.id)) skipped.push({ copyId: n.id, reason: "no_parent" });
  }

  // Allocate every new id first, so links between new notes and to existing clones remap.
  const noteIdMap = new Map<string, string>();
  for (const r of input.rows) noteIdMap.set(r.sourceNoteId, r.noteId);
  const newIdOf = new Map<string, string>();
  for (const n of ordered) {
    const id = input.newNoteId();
    newIdOf.set(n.id, id);
    noteIdMap.set(n.id, id);
  }

  // One tree-wide block map. A note whose ids collide with the vault gets fresh ids; the others keep theirs.
  const regenerated = new Map<string, boolean>();
  const blockMap = new Map<string, string>();
  for (const n of ordered) {
    const ids = blockIds.get(n.id) as string[];
    const clash = ids.some((id) => input.takenBlockIds.has(id));
    regenerated.set(n.id, clash);
    const known = clash ? new Map<string, string>() : new Map(ids.map((id) => [id, id]));
    for (const [from, to] of buildBlockIdMap([n.content], known, input.newBlockId)) {
      if (!blockMap.has(from)) blockMap.set(from, to);
    }
  }
  // A reference into a block of a note that is already cloned keeps its block id (a tracked clone
  // keeps the copy's block ids), instead of turning into a "not shared" placeholder.
  for (const n of ordered) {
    try {
      for (const ref of collectContentRefs(n.content).blockRefs) {
        if (rowByCopy.has(ref.noteId) && !blockMap.has(ref.blockId)) blockMap.set(ref.blockId, ref.blockId);
      }
    } catch {
      // already reported as bad_content above
    }
  }

  const adds: AddNotePlan[] = [];
  for (const n of ordered) {
    let content: string;
    try {
      content = rewriteForCopy(n.content, { noteIdMap, blockIdMap: blockMap }).content;
    } catch {
      skipped.push({ copyId: n.id, reason: "bad_content" });
      continue;
    }
    const parentCopy = n.parent_id as string;
    const parentNewId = fetched.has(parentCopy) ? (newIdOf.get(parentCopy) as string) : (rowByCopy.get(parentCopy) as AddRowInfo).noteId;
    const regen = regenerated.get(n.id) === true;
    adds.push({
      newId: newIdOf.get(n.id) as string,
      sourceId: n.id,
      title: n.title,
      content,
      parentNewId,
      sortOrder: null, // appended at the end of its parent, in the author's order
      tags: n.tags,
      frontmatter: n.frontmatter,
      forkedFromNoteId: n.id,
      forkedFromOwnerId: n.owner_id,
      forkBaseRevision: regen ? null : n.revision,
      cloneRootId: rootOf.get(n.id) as string,
      regenerated: regen,
    });
  }
  return { adds, skipped };
}
