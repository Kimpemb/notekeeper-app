// src/features/sharing/lib/followRemovedCore.ts
//
// Tier 2 (T2.7b): PURE planning for notes the author removed from the source (spec 4.6).
// Two choices per note: "keep" (stop tracking that note, nothing else changes) and "trash"
// (the existing trash flow, recoverable). No DB, no network, no store (node-testable).

export type RemovedChoice = "keep" | "trash";

export interface RemovedRequest {
  noteId: string;
  choice: RemovedChoice;
}

export interface RemovedRowLite {
  noteId: string;
  cloneRootId: string;
  state: string;
}

export interface RemovedPlan {
  /** Clone note ids whose follow row is set to stopped. */
  keep: string[];
  /** Clone note ids sent to the trash (notes inside them go with them). Never has a trashed ancestor in the list. */
  trash: string[];
  /** Requests ignored because the note is not (or no longer) a followed, removed note of this clone. */
  ignored: number;
}

/**
 * Accepts only notes that are in `removedIds` (the last check's removed list), belong to
 * `cloneRootId` and are still being followed, so a stale list can never stop or trash another
 * note. A note asked for twice is handled once (the last choice wins). A note whose ancestor is
 * also being trashed is dropped from the trash list: trashing the ancestor already covers it.
 */
export function planRemovedChoices(
  requests: readonly RemovedRequest[],
  rows: readonly RemovedRowLite[],
  removedIds: ReadonlySet<string>,
  cloneRootId: string,
  parentOf: (noteId: string) => string | null
): RemovedPlan {
  const rowByNote = new Map(rows.map((r) => [r.noteId, r]));
  const chosen = new Map<string, RemovedChoice>();
  let ignored = 0;
  for (const q of requests) {
    const r = rowByNote.get(q.noteId);
    if (!r || r.cloneRootId !== cloneRootId || r.state !== "following" || !removedIds.has(q.noteId)) {
      ignored++;
      continue;
    }
    chosen.set(q.noteId, q.choice);
  }
  const trashSet = new Set([...chosen].filter(([, c]) => c === "trash").map(([id]) => id));
  const hasTrashedAncestor = (id: string): boolean => {
    let p = parentOf(id);
    let guard = 0;
    while (p && p !== id && guard++ < 1000) {
      if (trashSet.has(p)) return true;
      p = parentOf(p);
    }
    return false;
  };
  const keep: string[] = [];
  const trash: string[] = [];
  for (const [id, c] of chosen) {
    if (c === "keep") keep.push(id);
    else if (!hasTrashedAncestor(id)) trash.push(id);
  }
  return { keep, trash, ignored };
}
