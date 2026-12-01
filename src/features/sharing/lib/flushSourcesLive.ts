// src/features/sharing/lib/flushSourcesLive.ts
//
// LIVE wiring for flushSources.ts (database, editor bookkeeping). Never import from a test.

import { getDb } from "@/features/notes/db/client";
import { openEditorCount, waitForSaves } from "@/features/editor/lib/pendingSaves";
import { flushOpenSources, type FlushResult } from "@/features/sharing/lib/flushSources";

/** Ids of the source root and every note under it (trashed ones included; they are never open). */
async function subtreeIds(rootId: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ id: string }[]>(
    `WITH RECURSIVE sub(id) AS (
       SELECT id FROM notes WHERE id = $1
       UNION ALL
       SELECT n.id FROM notes n JOIN sub ON n.parent_id = sub.id
     )
     SELECT id FROM sub`,
    [rootId]
  );
  return rows.map((r) => r.id);
}

/** Saves unsaved edits of open notes under rootId. Never throws: a failure means "not confirmed". */
export async function flushSourceTree(rootId: string): Promise<FlushResult> {
  try {
    const ids = await subtreeIds(rootId);
    return await flushOpenSources(ids, {
      openCount: openEditorCount,
      requestSave: () => window.dispatchEvent(new CustomEvent("idemora:force-save")),
      sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
      waitForSaves,
    });
  } catch (err) {
    console.warn("[publish] flush failed:", err);
    return { checked: [], unconfirmed: [rootId] };
  }
}
