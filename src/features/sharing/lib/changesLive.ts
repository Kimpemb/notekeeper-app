// src/features/sharing/lib/changesLive.ts
//
// M8.2: LIVE loader for the read-only Changes screen. Reads the local database only; writes
// nothing, calls no server and never throws. Never import this file from a test.
//
// For each note of a linked share it builds the three sides of the diff in COPY space:
//   theirs = the source rewritten for the copy (planPublish's content)
//   mine   = the copy now
//   base   = the copy's snapshot at the pinned revision (publish_links.last_published_copy_revision),
//            or null when there is no pin or the snapshot is gone
// and hands them to diffNoteForPublish.

import { getDb } from "@/features/notes/db/client";
import { computeBlockSnapshotsWithHash, loadBlockMapAtRevision, loadLiveBlockMap } from "@/features/notes/lib/blockRevisioning";
import type { BlockMap } from "@/features/notes/lib/threeWayDiff";
import { classifyError } from "@/features/sync/lib/classifyError";
import { planPublish } from "@/features/sharing/lib/publishPlan";
import { loadPublishState } from "@/features/sharing/lib/publishMirror";
import { loadVault } from "@/features/sharing/lib/publishLive";
import { decideCopyWrite, type ExistingCopy } from "@/features/sharing/lib/publishWrite";
import { summarizeDiff } from "@/features/sharing/lib/publishDiff";
import { diffNoteRevisions } from "@/features/notes/lib/threeWayDiff";
import { findOrphanCopies, type StoredLink } from "@/features/sharing/lib/shareActionsCore";
import { REFUSAL_TEXT } from "@/features/sharing/lib/shareDialogText";
import { blockLines, buildChangeRows, type ChangeInput, type ChangeRow } from "@/features/sharing/lib/changesList";

export type ChangesResult =
  | { kind: "ok"; rows: ChangeRow[]; /** True when some listed note had no base snapshot. */ anyNoBase: boolean }
  | { kind: "none" }
  | { kind: "error"; text: string };

type CopyRow = ExistingCopy & { id: string };

async function loadCopies(ids: string[]): Promise<Map<string, CopyRow>> {
  const db = await getDb();
  const out = new Map<string, CopyRow>();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    const rows = await db.select<CopyRow[]>(
      `SELECT id, title, content, parent_id, sort_order, tags, frontmatter, deleted_at
       FROM notes WHERE id IN (${marks})`,
      part
    );
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

async function mapOf(content: string): Promise<BlockMap> {
  const map: BlockMap = new Map();
  for (const b of await computeBlockSnapshotsWithHash(content)) map.set(b.blockId, b);
  return map;
}

export async function loadChanges(sourceRootId: string): Promise<ChangesResult> {
  try {
    const db = await getDb();
    const shares = await db.select<{ root_copy_id: string }[]>(
      `SELECT root_copy_id FROM publish_shares
       WHERE source_root_id = $1 AND state = 'linked'
       ORDER BY created_at DESC LIMIT 1`,
      [sourceRootId]
    );
    if (shares.length === 0) return { kind: "none" };
    const rootCopyId = shares[0].root_copy_id;

    const state = await loadPublishState();
    const { vault } = await loadVault(sourceRootId);
    const plan = planPublish({
      rootId: sourceRootId,
      vault,
      containerId: state.containerId,
      existingLinks: state.links,
      linkRoots: state.linkRoots,
      knownBlocks: state.blocks,
      newId: () => crypto.randomUUID(),
    });
    if (!plan.ok) return { kind: "error", text: REFUSAL_TEXT[plan.reason] };

    const stored = await db.select<(StoredLink & { last_published_copy_revision: number | null })[]>(
      `SELECT copy_note_id, source_note_id, last_published_copy_revision
       FROM publish_links WHERE root_copy_id = $1`,
      [rootCopyId]
    );
    const pinByCopy = new Map(stored.map((l) => [l.copy_note_id, l.last_published_copy_revision]));
    const orphanIds = findOrphanCopies(stored, plan.notes.map((n) => n.copyId));

    const copies = await loadCopies([...plan.notes.filter((n) => !n.isNew).map((n) => n.copyId), ...orphanIds]);

    const inputs: ChangeInput[] = [];
    let noBase = new Set<string>();
    for (const n of plan.notes) {
      const copy = n.isNew ? undefined : copies.get(n.copyId);
      if (!copy) {
        inputs.push({ key: n.sourceId, title: n.title, kind: "new", summary: null });
        continue;
      }
      if (copy.deleted_at !== null) continue; // Publish would skip a copy in the trash.

      const detailsDiffer = decideCopyWrite({ ...copy, content: n.content }, n) !== "unchanged";
      if (copy.content === n.content && !detailsDiffer) continue;

      const pin = pinByCopy.get(n.copyId);
      const base = pin === null || pin === undefined ? null : await loadBlockMapAtRevision(n.copyId, pin);
      const results = diffNoteRevisions(base, await mapOf(n.content), await loadLiveBlockMap(copy.content));
      const summary = summarizeDiff(results, base !== null, detailsDiffer);
      if (base === null) noBase.add(n.sourceId);
      inputs.push({ key: n.sourceId, title: n.title, kind: "existing", summary, blockLines: blockLines(results) });
    }

    const sourceTitle = new Map(vault.map((v) => [v.id, v.title]));
    for (const l of stored) {
      if (!orphanIds.includes(l.copy_note_id)) continue;
      const copy = copies.get(l.copy_note_id);
      if (!copy || copy.deleted_at !== null) continue;
      inputs.push({
        key: l.copy_note_id,
        title: sourceTitle.get(l.source_note_id) ?? copy.title,
        kind: "removed",
        summary: null,
      });
    }

    const rows = buildChangeRows(inputs);
    const listed = new Set(rows.map((r) => r.key));
    noBase = new Set([...noBase].filter((k) => listed.has(k)));
    return { kind: "ok", rows, anyNoBase: noBase.size > 0 };
  } catch (err) {
    console.warn("[changes] load failed:", err);
    return { kind: "error", text: classifyError(err, "load").text };
  }
}
