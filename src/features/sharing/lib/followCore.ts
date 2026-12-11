// src/features/sharing/lib/followCore.ts
//
// Tier 2 (T2.2): PURE check planner. Takes what the cheap listing returned (one list of hosted
// rows per followed share) and the local clone_follow rows, and says what changed upstream.
// No DB, no network, no store (node-testable). Spec section 4.3.
//
// Names follow the built table (T2.1): note_id is the clone note, source_note_id the copy note.

export type FollowState = "following" | "paused" | "stopped";

/** One local clone_follow row, as followLive.ts will read it. */
export interface FollowRow {
  noteId: string;
  sourceNoteId: string;
  shareRootId: string | null;
  /** The copy's revision at the last agreement. null = no base (existing clone, second device). */
  baseCopyRevision: number | null;
  /** The copy's parent as last seen. null until the first check (a null never reports a move). */
  seenParentId: string | null;
  state: FollowState;
}

/** One row of the hosted listing (id, parent_id, title, tags, revision, updated_at, deleted_at). */
export interface ListingRow {
  id: string;
  parent_id: string | null;
  title: string | null;
  revision: number | null;
  updated_at: string | number | null;
  deleted_at: string | number | null;
}

/** A successful listing of one share. An empty `rows` is a real answer: nothing readable. */
export interface ShareListing {
  shareRootId: string;
  rows: readonly ListingRow[];
}

export interface FollowCounts {
  /** Notes whose content changed upstream (the diff decides what that means). */
  changed: number;
  /** New upstream notes. */
  added: number;
  /** Notes removed upstream. */
  removed: number;
  /** Notes moved upstream: information only. */
  moved: number;
}

export interface SharePlan {
  shareRootId: string;
  /** "paused" only after a successful, empty listing. */
  state: "following" | "paused";
  /** Clone note ids that need the diff. */
  changed: string[];
  /** Clone note ids whose copy is gone or deleted. */
  removed: string[];
  /** Clone note ids whose copy moved (information). */
  moved: string[];
  /** Copy note ids that are new under a followed parent. */
  added: string[];
  /** For each added copy note, the copy id of its parent (to place it under the parent's clone). */
  addedParent: Record<string, string>;
  /**
   * For each added copy note, the copy id of the nearest FOLLOWED note above it. It is the direct
   * parent for a note added under a followed note, and further up for a note inside a new folder.
   * It says which clone root the new note belongs to and where the sidebar dot goes.
   */
  addedAnchor: Record<string, string>;
  /** Clone note ids that matched and need nothing. */
  unchanged: string[];
  /** Clone note ids of rows that had no base: the first check shows every difference. */
  noBase: string[];
  counts: FollowCounts;
}

export interface FollowCheckPlan {
  shares: SharePlan[];
  /** Share ids that had following rows but no listing in this run (not checked, state untouched). */
  unchecked: string[];
  /** Rows with no share root yet: followLive.ts derives it and runs again. */
  needsShareRoot: string[];
  total: FollowCounts;
}

const ZERO: FollowCounts = { changed: 0, added: 0, removed: 0, moved: 0 };

export function addCounts(a: FollowCounts, b: FollowCounts): FollowCounts {
  return {
    changed: a.changed + b.changed,
    added: a.added + b.added,
    removed: a.removed + b.removed,
    moved: a.moved + b.moved,
  };
}

/** What the chip and the dot count as "updates": moves are information only. */
export function updateCount(c: FollowCounts): number {
  return c.changed + c.added + c.removed;
}

/** Copy note id -> clone note id, for every row (stopped ones too, so links keep resolving). */
export function buildCopyToCloneMap(rows: readonly Pick<FollowRow, "noteId" | "sourceNoteId">[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of rows) m.set(r.sourceNoteId, r.noteId);
  return m;
}

/**
 * Plans one run. `listings` holds only shares whose listing succeeded; a share with following rows
 * and no listing (offline, error) is returned in `unchecked` and keeps its state. Rows in state
 * "stopped" are never checked but still count as "has a row" for the new-note rule.
 */
export function planFollowCheck(
  listings: readonly ShareListing[],
  rows: readonly FollowRow[],
  /** Copy ids whose clone note the person trashed or deleted. Never offered as new, and nothing under them is. */
  dismissedCopyIds: ReadonlySet<string> = new Set()
): FollowCheckPlan {
  const byShare = new Map<string, FollowRow[]>();
  const needsShareRoot: string[] = [];
  for (const r of rows) {
    if (r.shareRootId === null) {
      if (r.state !== "stopped") needsShareRoot.push(r.noteId);
      continue;
    }
    const list = byShare.get(r.shareRootId) ?? [];
    list.push(r);
    byShare.set(r.shareRootId, list);
  }

  const listed = new Map(listings.map((l) => [l.shareRootId, l]));
  const shares: SharePlan[] = [];
  const unchecked: string[] = [];
  let total = ZERO;

  for (const [shareRootId, shareRows] of byShare) {
    const active = shareRows.filter((r) => r.state !== "stopped");
    if (active.length === 0) continue;
    const listing = listed.get(shareRootId);
    if (!listing) {
      unchecked.push(shareRootId);
      continue;
    }
    const plan = planShare(listing, shareRows, dismissedCopyIds);
    shares.push(plan);
    total = addCounts(total, plan.counts);
  }
  return { shares, unchecked, needsShareRoot, total };
}

function planShare(listing: ShareListing, shareRows: readonly FollowRow[], dismissed: ReadonlySet<string>): SharePlan {
  const base: SharePlan = {
    shareRootId: listing.shareRootId,
    state: "following",
    changed: [],
    removed: [],
    moved: [],
    added: [],
    addedParent: {},
    addedAnchor: {},
    unchanged: [],
    noBase: [],
    counts: { ...ZERO },
  };

  // Nothing readable: the source is not available now. Nothing else is reported.
  if (listing.rows.length === 0) return { ...base, state: "paused" };

  const copies = new Map(listing.rows.map((r) => [r.id, r]));
  const rowByCopy = new Map(shareRows.map((r) => [r.sourceNoteId, r]));

  for (const r of shareRows) {
    if (r.state === "stopped") continue;
    const copy = copies.get(r.sourceNoteId);
    if (!copy || copy.deleted_at !== null) {
      base.removed.push(r.noteId);
      continue;
    }
    if (r.baseCopyRevision === null) {
      base.noBase.push(r.noteId);
      base.changed.push(r.noteId);
    } else if (copy.revision === null || copy.revision !== r.baseCopyRevision) {
      // Greater is the normal case. Lower or unknown cannot be compared, so the diff decides.
      base.changed.push(r.noteId);
    } else {
      base.unchanged.push(r.noteId);
    }
    if (r.seenParentId !== null && copy.parent_id !== r.seenParentId) base.moved.push(r.noteId);
  }

  // New upstream: a live copy with no row of its own, under a followed (not stopped) live copy, or
  // under another new note, so a whole new folder arrives in one go. Parents come before children.
  const kids = new Map<string, ListingRow[]>();
  for (const copy of listing.rows) {
    if (copy.deleted_at !== null || rowByCopy.has(copy.id) || dismissed.has(copy.id) || copy.parent_id === null) continue;
    const list = kids.get(copy.parent_id) ?? [];
    list.push(copy);
    kids.set(copy.parent_id, list);
  }
  const queue: Array<{ copyId: string; anchor: string }> = [];
  for (const r of shareRows) {
    const own = copies.get(r.sourceNoteId);
    if (r.state !== "stopped" && own && own.deleted_at === null) queue.push({ copyId: r.sourceNoteId, anchor: r.sourceNoteId });
  }
  while (queue.length > 0) {
    const { copyId, anchor } = queue.shift() as { copyId: string; anchor: string };
    for (const kid of kids.get(copyId) ?? []) {
      base.added.push(kid.id);
      base.addedParent[kid.id] = copyId;
      base.addedAnchor[kid.id] = anchor;
      queue.push({ copyId: kid.id, anchor });
    }
  }

  base.counts = {
    changed: base.changed.length,
    added: base.added.length,
    removed: base.removed.length,
    moved: base.moved.length,
  };
  return base;
}
