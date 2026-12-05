// src/features/sharing/lib/publishSelected.ts
//
// M8.3: LIVE. Publish selected: merge the chosen source notes into their copies by block,
// write them, record only what was written, push, and update the hosted mirror. Never import
// this file from a test.
//
// Differences from Publish all: copy-only edits are kept (blocks both sides changed follow the
// per-note choice), notes not chosen are untouched, and nothing is trashed (8.4 owns removed
// sources). Nothing is written if any chosen note cannot be merged.

import { getDb } from "@/features/notes/db/client";
import { loadBlockMapAtRevision, loadLiveBlockMap, computeBlockSnapshotsWithHash } from "@/features/notes/lib/blockRevisioning";
import { diffNoteRevisions, type BlockMap } from "@/features/notes/lib/threeWayDiff";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { pushToHostedSync } from "@/features/sync/lib/pushToHostedSync";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { supabase } from "@/features/sync/db/supabaseClient";
import { planPublish, type CopyNotePlan } from "@/features/sharing/lib/publishPlan";
import { PIN_COPY_REVISION_SQL, loadPublishState, valuesPlaceholders } from "@/features/sharing/lib/publishMirror";
import { loadVault, writeCopies } from "@/features/sharing/lib/publishLive";
import { pushMirror } from "@/features/sharing/lib/mirrorSyncLive";
import { flushSourceTree } from "@/features/sharing/lib/flushSourcesLive";
import { mapShareError, pushInOrder } from "@/features/sharing/lib/publishShareCore";
import { REFUSAL_TEXT, shareErrorText } from "@/features/sharing/lib/shareDialogText";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";
import { expandSelection, mergeCopyContent } from "@/features/sharing/lib/publishSelectedCore";

export interface Selection {
  sourceId: string;
  /** For blocks both sides changed or one side removed: true takes the source's version. */
  takeSource: boolean;
}

export type PublishSelectedOutcome =
  | { ok: false; text: string }
  | { ok: false; text: string; mergeFailed: number }
  | { ok: true; written: number; notWritten: number; mirrorSynced: boolean };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function mapOf(content: string): Promise<BlockMap> {
  const map: BlockMap = new Map();
  for (const b of await computeBlockSnapshotsWithHash(content)) map.set(b.blockId, b);
  return map;
}

export async function publishSelected(sourceRootId: string, selections: readonly Selection[]): Promise<PublishSelectedOutcome> {
  const session = useSyncStore.getState().session;
  if (!session) return { ok: false, text: REFUSAL_TEXT.not_signed_in };
  if (selections.length === 0) return { ok: false, text: "Nothing is ticked." };
  if (!(await isVaultGateOpen())) return { ok: false, text: REFUSAL_TEXT.sync_paused };
  const ownerId = session.user.id;

  await flushSourceTree(sourceRootId); // save edits still sitting in open editors (Q21)

  const db = await getDb();
  const shares = await db.select<{ root_copy_id: string }[]>(
    `SELECT root_copy_id FROM publish_shares WHERE source_root_id = $1 AND state = 'linked' ORDER BY created_at DESC LIMIT 1`,
    [sourceRootId]
  );
  if (shares.length === 0) return { ok: false, text: "This note has no linked share." };
  const rootCopyId = shares[0].root_copy_id;

  const state = await loadPublishState();
  const { vault, revisions } = await loadVault(sourceRootId);
  const plan = planPublish({
    rootId: sourceRootId, vault, containerId: state.containerId, existingLinks: state.links,
    linkRoots: state.linkRoots, knownBlocks: state.blocks, newId: () => crypto.randomUUID(),
  });
  if (!plan.ok) return { ok: false, text: REFUSAL_TEXT[plan.reason] };

  const takeBy = new Map(selections.map((s) => [s.sourceId, s.takeSource]));
  const chosenIds = new Set(
    expandSelection(plan.notes, new Set(selections.map((s) => s.sourceId)))
  );
  const chosen = plan.notes.filter((n) => chosenIds.has(n.sourceId));
  if (chosen.length === 0) return { ok: false, text: "The ticked notes are no longer part of this share." };

  // Existing copies for the chosen, not-new notes.
  const existing = new Map<string, { content: string }>();
  const oldIds = chosen.filter((n) => !n.isNew).map((n) => n.copyId);
  for (let i = 0; i < oldIds.length; i += 200) {
    const part = oldIds.slice(i, i + 200);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    for (const r of await db.select<{ id: string; content: string }[]>(`SELECT id, content FROM notes WHERE id IN (${marks})`, part)) {
      existing.set(r.id, r);
    }
  }
  const pins = new Map(
    (await db.select<{ copy_note_id: string; last_published_copy_revision: number | null }[]>(
      `SELECT copy_note_id, last_published_copy_revision FROM publish_links WHERE root_copy_id = $1`, [rootCopyId]
    )).map((r) => [r.copy_note_id, r.last_published_copy_revision])
  );

  // Merge everything first. If any note cannot be merged, write nothing.
  const finalContent = new Map<string, string>();
  let mergeFailed = 0;
  for (const n of chosen) {
    const copy = existing.get(n.copyId);
    if (n.isNew || !copy || copy.content === n.content) {
      finalContent.set(n.copyId, n.content);
      continue;
    }
    const pin = pins.get(n.copyId);
    const base = pin === null || pin === undefined ? null : await loadBlockMapAtRevision(n.copyId, pin);
    const results = diffNoteRevisions(base, await mapOf(n.content), await loadLiveBlockMap(copy.content));
    const merged = mergeCopyContent(copy.content, n.content, results, takeBy.get(n.sourceId) ?? false);
    if (!merged.ok) {
      mergeFailed++;
      continue;
    }
    finalContent.set(n.copyId, merged.content);
  }
  if (mergeFailed > 0) return { ok: false, text: "merge failed", mergeFailed };

  const writePlan = {
    ...plan,
    notes: plan.notes.map((n): CopyNotePlan => (finalContent.has(n.copyId) ? { ...n, content: finalContent.get(n.copyId)! } : n)),
  };
  const onlyIds = new Set(chosen.map((n) => n.copyId));
  const tally = await writeCopies(writePlan, onlyIds);
  const notWritten = new Set([...tally.skippedBusy, ...tally.skippedTrash]);
  const written = chosen.filter((n) => !notWritten.has(n.copyId));

  // Record only what was written: link rows, the pin, and the block map rows of those notes.
  for (const n of written) {
    await db.execute(
      `INSERT INTO publish_links (copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT(copy_note_id) DO UPDATE SET root_copy_id = excluded.root_copy_id,
         source_note_id = excluded.source_note_id,
         last_published_source_revision = excluded.last_published_source_revision`,
      [n.copyId, rootCopyId, ownerId, n.sourceId, revisions.get(n.sourceId) ?? 0]
    );
    await db.execute(PIN_COPY_REVISION_SQL, [n.copyId, finalContent.get(n.copyId)!]);
  }
  const writtenCopyIds = new Set(written.map((n) => n.copyId));
  const rows = plan.blockRows.filter((r) => writtenCopyIds.has(r.copyNoteId));
  for (let i = 0; i < rows.length; i += 100) {
    const part = rows.slice(i, i + 100);
    const params: unknown[] = [];
    for (const r of part) params.push(r.copyNoteId, r.sourceBlockId, r.copyBlockId);
    await db.execute(
      `INSERT INTO publish_block_map (copy_note_id, source_block_id, copy_block_id)
       VALUES ${valuesPlaceholders(part.length, 3)}
       ON CONFLICT(copy_note_id, source_block_id) DO UPDATE SET copy_block_id = excluded.copy_block_id`,
      params
    );
  }
  await useCopyIdStore.getState().load();

  // Push the written copies (parents first), re-flag the tree for new notes, send the mirror.
  const run = await pushInOrder(written.map((n) => n.copyId), (id) => pushToHostedSync(id), sleep);
  if (run.failed.length > 0) {
    return { ok: false, text: `${run.failed.length} copies could not be sent. Publish again to finish.` };
  }
  if (written.some((n) => n.isNew)) {
    const { error } = await supabase.rpc("share_note", { p_root_id: rootCopyId, p_user_ids: [] });
    if (error) return { ok: false, text: shareErrorText(mapShareError(error)) };
  }
  let mirrorSynced = true;
  try {
    await pushMirror(rootCopyId);
  } catch (err) {
    mirrorSynced = false;
    console.warn("[publish] mirror sync failed:", err);
  }
  return { ok: true, written: written.length, notWritten: notWritten.size, mirrorSynced };
}
