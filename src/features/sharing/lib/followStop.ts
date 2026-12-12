// src/features/sharing/lib/followStop.ts
//
// Tier 2 (T2.8): LIVE "Stop following" (spec 5.2, Q2-2). Sets follow rows to stopped: local
// bookkeeping only. No note is read, written, moved or deleted, so no lock, backup or open-tab care
// is needed, and it also works while the source is paused. The base stays in the row, so a later
// "follow again" could resume without guessing. Later checks skip a stopped row, and the
// existing-clone backfill never takes it up again (it has a row). Never import from a test.

import { getDb } from "@/features/notes/db/client";

/** Stops following every note of one clone. Returns how many rows were changed, or null on failure. Never throws. */
export async function stopFollowingRoot(cloneRootId: string): Promise<number | null> {
  try {
    const db = await getDb();
    const n = await db.select<{ c: number }[]>(`SELECT COUNT(*) AS c FROM clone_follow WHERE clone_root_id = $1 AND state != 'stopped'`, [cloneRootId]);
    await db.execute(`UPDATE clone_follow SET state = 'stopped' WHERE clone_root_id = $1 AND state != 'stopped'`, [cloneRootId]);
    return n[0]?.c ?? 0;
  } catch (err) {
    console.warn("[follow] stopping a clone failed:", cloneRootId, err);
    return null;
  }
}

/** Stops following one note. Returns false on failure. Never throws. */
export async function stopFollowingNote(noteId: string): Promise<boolean> {
  try {
    const db = await getDb();
    await db.execute(`UPDATE clone_follow SET state = 'stopped' WHERE note_id = $1`, [noteId]);
    return true;
  } catch (err) {
    console.warn("[follow] stopping a note failed:", noteId, err);
    return false;
  }
}
