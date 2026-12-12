// src/features/sharing/lib/followExistingCore.ts
//
// Tier 2 (T2.8): PURE planning of follow rows for clones that have none: a clone made before
// Tier 2, or one that arrived on a second device (the table is local only, the fork columns sync).
// Spec 7.4. The row's base is left EMPTY (never reconstructed: never guess) but it carries the
// copy's real revision (notes.fork_base_revision), so a source that has not changed since the
// clone shows as "Up to date" and only a real upstream change is reviewed, every difference as a
// decision. No DB, no network, no store (node-testable).

export interface ExistingFork {
  id: string;
  parentId: string | null;
  /** notes.forked_from_note_id: the copy's id. */
  sourceNoteId: string;
  /** notes.forked_from_owner_id. */
  ownerId: string | null;
  /** notes.fork_base_revision. Null = no upstream tracking (regenerated block ids). */
  forkBaseRevision: number | null;
}

export interface ExistingRowRef {
  noteId: string;
  cloneRootId: string;
}

export interface NewExistingRow {
  noteId: string;
  cloneRootId: string;
  shareRootId: string;
  sourceNoteId: string;
  sourceOwnerId: string;
  baseCopyRevision: number;
}

/** A clone note that could get a row: tracked at clone time, owner known, and no row of any state. */
export function needsRow(f: ExistingFork, rowNoteIds: ReadonlySet<string>): boolean {
  return f.forkBaseRevision !== null && f.ownerId !== null && !rowNoteIds.has(f.id);
}

/** True when any clone note still needs a row (decides whether a check has work to do). */
export function pendingBackfill(forks: readonly ExistingFork[], rowNoteIds: ReadonlySet<string>): boolean {
  return forks.some((f) => needsRow(f, rowNoteIds));
}

/**
 * Rows to create. `shareRootOfCopy` is what the server said for each copy (a copy it did not
 * answer for is skipped and tried at the next check). The clone root of a note is the top of its
 * run of cloned notes from the same owner and share; under a note that already has a row it
 * joins that row's clone.
 */
export function planExistingRows(
  forks: readonly ExistingFork[],
  existing: readonly ExistingRowRef[],
  shareRootOfCopy: ReadonlyMap<string, string>
): NewExistingRow[] {
  const rowNoteIds = new Set(existing.map((r) => r.noteId));
  const byId = new Map(forks.map((f) => [f.id, f]));
  const existingRoot = new Map(existing.map((r) => [r.noteId, r.cloneRootId]));
  const planned = new Map<string, ExistingFork>();
  for (const f of forks) {
    if (needsRow(f, rowNoteIds) && shareRootOfCopy.has(f.sourceNoteId)) planned.set(f.id, f);
  }

  const rootOf = (id: string): string => {
    let cur = id;
    for (let guard = 0; guard < 1000; guard++) {
      const f = byId.get(cur);
      const p = f?.parentId ? byId.get(f.parentId) : undefined;
      if (!f || !p) return cur;
      const joined = existingRoot.get(p.id);
      if (joined !== undefined) return joined;
      const pp = planned.get(p.id);
      const same = pp && pp.ownerId === f.ownerId && shareRootOfCopy.get(pp.sourceNoteId) === shareRootOfCopy.get(f.sourceNoteId);
      if (!same) return cur;
      cur = p.id;
    }
    return cur;
  };

  const out: NewExistingRow[] = [];
  for (const f of planned.values()) {
    out.push({
      noteId: f.id,
      cloneRootId: rootOf(f.id),
      shareRootId: shareRootOfCopy.get(f.sourceNoteId) as string,
      sourceNoteId: f.sourceNoteId,
      sourceOwnerId: f.ownerId as string,
      baseCopyRevision: f.forkBaseRevision as number,
    });
  }
  return out;
}

/** The empty base, as stored: the columns are NOT NULL, and valid note content is never "". */
export const NO_BASE = "";

export const INSERT_EXISTING_ROW_SQL = `INSERT OR IGNORE INTO clone_follow
  (note_id, clone_root_id, source_note_id, source_owner_id, base_copy_revision,
   base_title, base_content, base_tags, base_frontmatter, created_at, share_root_id, state)
  VALUES ($1, $2, $3, $4, $5, '', '', NULL, NULL, $6, $7, 'following')`;
