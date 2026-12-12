// src/features/sharing/lib/followExisting.ts
//
// Tier 2 (T2.8): LIVE half of "existing clones and second devices" (spec 7.4). Creates the
// follow rows a clone note is missing. Never import this file from a test. Pure rules: followExistingCore.
//
// Follow metadata only: no note is read for content, written or moved. A row is made only for a
// clone note that has none of any state, so a note the person stopped (or whose row was cleared)
// is never taken up again, and an existing base is never overwritten (INSERT OR IGNORE). The base
// stays empty: the first real upstream change is reviewed note by note, as decisions.
// A copy the server will not answer for (not shared with this person now) gets no row and is
// tried again at the next check.

import { getDb } from "@/features/notes/db/client";
import { fetchShareRoots, loadForkNotes } from "@/features/sharing/lib/followLive";
import { INSERT_EXISTING_ROW_SQL, planExistingRows } from "@/features/sharing/lib/followExistingCore";

export type BackfillResult = { ok: true; created: number } | { ok: false; offline: boolean };

export async function backfillExistingClones(): Promise<BackfillResult> {
  try {
    const db = await getDb();
    const forks = await loadForkNotes();
    const existing = await db.select<{ note_id: string; clone_root_id: string }[]>(`SELECT note_id, clone_root_id FROM clone_follow`);
    const rowIds = new Set(existing.map((r) => r.note_id));
    const candidates = forks.filter((f) => f.forkBaseRevision != null && f.ownerId !== null && !rowIds.has(f.id));
    if (candidates.length === 0) return { ok: true, created: 0 };

    const roots = await fetchShareRoots([...new Set(candidates.map((f) => f.sourceNoteId))]);
    if (!roots.ok) return { ok: false, offline: roots.offline };

    const rows = planExistingRows(
      forks.map((f) => ({ id: f.id, parentId: f.parentId, sourceNoteId: f.sourceNoteId, ownerId: f.ownerId, forkBaseRevision: f.forkBaseRevision ?? null })),
      existing.map((r) => ({ noteId: r.note_id, cloneRootId: r.clone_root_id })),
      roots.map
    );
    const now = Date.now();
    for (const r of rows) {
      await db.execute(INSERT_EXISTING_ROW_SQL, [r.noteId, r.cloneRootId, r.sourceNoteId, r.sourceOwnerId, r.baseCopyRevision, now, r.shareRootId]);
    }
    return { ok: true, created: rows.length };
  } catch (err) {
    console.warn("[follow] adding follow rows for existing clones failed:", err);
    return { ok: false, offline: false };
  }
}
