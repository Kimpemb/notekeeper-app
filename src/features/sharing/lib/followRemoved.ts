// src/features/sharing/lib/followRemoved.ts
//
// Tier 2 (T2.7b): LIVE half of the choice for notes the author removed from the source. Never
// import this file from a test. Spec section 4.6.
//
// "Keep my copy": the follow row is set to stopped (local bookkeeping only: the note is not
// touched, and later checks skip it). "Move to trash": the note goes through the app's own trash
// flow (useNoteStore.deleteNote), so it is recoverable and its tab closes; notes inside it go with
// it, as with any trash. A note is only counted after its step succeeded, and a failure leaves
// every other note as it was. No backup is needed: nothing is rewritten, and trash is undoable.
// The follow row of a trashed note is kept, so restoring the note restores following.

import { getDb } from "@/features/notes/db/client";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { tryLockNote } from "@/features/sync/lib/noteLock";
import { isNoteOpen } from "@/features/sync/lib/pullFromHostedSync";
import { loadFollowRows } from "@/features/sharing/lib/followLive";
import { planRemovedChoices, type RemovedRequest } from "@/features/sharing/lib/followRemovedCore";
import type { RemovedOutcomeText } from "@/features/sharing/lib/followText";

export interface RemovedArgs {
  cloneRootId: string;
  requests: RemovedRequest[];
  /** Clone note ids the last check listed as removed for this clone. */
  removedIds: ReadonlySet<string>;
  /** Called with the notes about to be trashed, so the caller can close their tabs. */
  beforeTrash: (noteIds: string[]) => Promise<void>;
}

export type RemovedResult = { ok: true; outcome: RemovedOutcomeText } | { ok: false };

/** Applies the person's choices for removed notes. Never throws. */
export async function resolveRemoved(args: RemovedArgs): Promise<RemovedResult> {
  const outcome: RemovedOutcomeText = { kept: 0, trashed: 0, busy: 0, failed: 0, ignored: 0 };
  try {
    const rows = await loadFollowRows(); // fresh: a note trashed or stopped since the list was shown is ignored
    const parents = new Map(useNoteStore.getState().notes.map((n) => [n.id, n.parent_id]));
    const plan = planRemovedChoices(args.requests, rows, args.removedIds, args.cloneRootId, (id) => parents.get(id) ?? null);
    outcome.ignored = plan.ignored;

    const db = await getDb();
    for (const id of plan.keep) {
      try {
        await db.execute(`UPDATE clone_follow SET state = 'stopped' WHERE note_id = $1`, [id]);
        outcome.kept++;
      } catch (err) {
        console.warn("[follow] keeping a removed note failed:", id, err);
        outcome.failed++;
      }
    }

    if (plan.trash.length > 0) {
      await args.beforeTrash(plan.trash);
      for (const id of plan.trash) {
        if (isNoteOpen(id)) {
          outcome.busy++; // its tab did not close in time; nothing was changed
          continue;
        }
        const release = tryLockNote(id, "reconcile");
        if (!release) {
          outcome.busy++;
          continue;
        }
        try {
          await useNoteStore.getState().deleteNote(id);
          outcome.trashed++;
        } catch (err) {
          console.warn("[follow] trashing a removed note failed:", id, err);
          outcome.failed++;
        } finally {
          release();
        }
      }
    }
  } catch (err) {
    console.warn("[follow] choosing for removed notes failed:", err);
    return { ok: false };
  }
  return { ok: true, outcome };
}
