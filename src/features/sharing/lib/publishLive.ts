// src/features/sharing/lib/publishLive.ts
//
// M4.2b-3b: the LIVE half of Publish all. Loads the subtree, plans, writes the copy notes with
// the commitLive.ts write sequence, then records the mirror tables. No UI yet; try it from the
// dev console (see the handoff): const m = await import('/src/features/sharing/lib/publishLive.ts')
// then await m.publishAll('<source root note id>').
//
// Does NOT call share_note or sync (4.3). Never import this file from a test.

import { getDb } from "@/features/notes/db/client";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { nudgeIndexer } from "@/features/ai/lib/indexer";
import {
  createNote,
  updateNote,
  syncNoteBlocks,
  syncBacklinks,
  extractNoteLinkIdsFromJson,
  getAllNotes,
  getTrashedNotes,
  trashNote,
} from "@/features/notes/db/queries";
import { writeBlockRevisionSnapshot } from "@/features/notes/lib/blockRevisioning";
import { tryLockNote } from "@/features/sync/lib/noteLock";
import { isNoteOpen } from "@/features/sync/lib/pullFromHostedSync";
import { generatePlaintextLive } from "@/features/sync/lib/reconcileDryRun";
import {
  planPublish,
  type PublishPlanResult,
  type PublishRefusal,
  type SkippedNote,
  type SourceNote,
} from "@/features/sharing/lib/publishPlan";
import { loadPublishState, recordPublish, rememberContainer } from "@/features/sharing/lib/publishMirror";
import {
  decideCopyWrite,
  emptyTally,
  type ExistingCopy,
  type WriteTally,
} from "@/features/sharing/lib/publishWrite";
import { findOrphanCopies, orphanTops, type StoredLink } from "@/features/sharing/lib/shareActionsCore";
import { revisionsForRecord } from "@/features/sharing/lib/publishSelectedCore";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";

type OkPlan = Extract<PublishPlanResult, { ok: true }>;

export interface OrphanResult {
  /** Copy ids moved to the trash by this publish (tops of orphan subtrees first). Push these. */
  trashed: string[];
  /** Orphan copy ids left alone this time (open, locked, or other copies were not written). Publish again. */
  busy: string[];
}

export type PublishOutcome =
  | { ok: false; reason: PublishRefusal | "not_signed_in" }
  | {
      ok: true;
      rootCopyId: string;
      tally: WriteTally;
      skipped: SkippedNote[];
      /** True when some copies were not written (open, locked or trashed). Publish again to finish. */
      incomplete: boolean;
      /** Container id first, then every copy id, parents before children. The push order (4.3). */
      pushOrder: string[];
      orphans: OrphanResult;
    };

/** Light columns for every note; content only for the subtree under rootId. */
export async function loadVault(rootId: string): Promise<{ vault: SourceNote[]; revisions: Map<string, number> }> {
  const db = await getDb();
  const sub = `WITH RECURSIVE sub(id) AS (
      SELECT id FROM notes WHERE id = $1
      UNION ALL
      SELECT n.id FROM notes n JOIN sub ON n.parent_id = sub.id
    )`;
  const vault = await db.select<SourceNote[]>(
    `${sub}
     SELECT id, title,
            CASE WHEN id IN (SELECT id FROM sub) THEN content ELSE '' END AS content,
            parent_id, sort_order, tags, frontmatter, source_type, rag_excluded, deleted_at
     FROM notes`,
    [rootId]
  );
  const revRows = await db.select<{ id: string; revision: number }[]>(
    `${sub} SELECT id, revision FROM notes WHERE id IN (SELECT id FROM sub)`,
    [rootId]
  );
  return { vault, revisions: new Map(revRows.map((r) => [r.id, r.revision])) };
}

async function loadExisting(copyIds: string[]): Promise<Map<string, ExistingCopy>> {
  const db = await getDb();
  const out = new Map<string, ExistingCopy>();
  for (let i = 0; i < copyIds.length; i += 200) {
    const part = copyIds.slice(i, i + 200);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    const rows = await db.select<(ExistingCopy & { id: string })[]>(
      `SELECT id, title, content, parent_id, sort_order, tags, frontmatter, deleted_at
       FROM notes WHERE id IN (${marks})`,
      part
    );
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

/** Best-effort follow-ups after a copy note's content is written. Never throws. */
async function afterWrite(noteId: string, title: string, content: string): Promise<void> {
  try {
    await writeBlockRevisionSnapshot(noteId, content);
  } catch (err) {
    console.warn("[publish] block snapshot failed:", noteId, err);
  }
  try {
    await syncBacklinks(noteId, extractNoteLinkIdsFromJson(content));
  } catch (err) {
    console.warn("[publish] backlinks failed:", noteId, err);
  }
  if (useAIStore.getState().enabled) {
    try {
      await syncNoteBlocks(noteId, content, "note", title);
    } catch (err) {
      console.warn("[publish] embedding enqueue failed:", noteId, err);
    }
  }
}

/**
 * Writes the planned copy notes. M8.3: `only` limits the run to those copy ids (Publish
 * selected); notes outside it are neither written nor counted.
 */
export async function writeCopies(plan: OkPlan, only?: ReadonlySet<string>): Promise<WriteTally> {
  const tally = emptyTally();

  // The container, on first use. A top-level note with the plan's pre-chosen id.
  if (plan.container.create) {
    await createNote({ id: plan.container.id, title: plan.container.title, parent_id: null });
  }
  await rememberContainer(plan.container.id);

  const existing = await loadExisting(plan.notes.filter((n) => !only || only.has(n.copyId)).map((n) => n.copyId));
  let touched = false;

  for (const n of plan.notes) {
    if (only && !only.has(n.copyId)) continue;
    const ex = existing.get(n.copyId) ?? null;
    const decision = decideCopyWrite(ex, n);
    if (decision === "unchanged") {
      tally.unchanged++;
      continue;
    }
    if (decision === "in_trash") {
      tally.skippedTrash.push(n.copyId);
      continue;
    }

    const plaintext = generatePlaintextLive(n.content) ?? "";

    if (decision === "create") {
      await createNote({
        id: n.copyId,
        title: n.title,
        content: n.content,
        plaintext,
        tags: n.tags,
        frontmatter: n.frontmatter,
        parent_id: n.parentCopyId,
        sort_order: n.sortOrder,
      });
      tally.created++;
      touched = true;
      await afterWrite(n.copyId, n.title, n.content);
      continue;
    }

    // update: same lock rules as the sync commit. Skip a note that is open or busy.
    if (isNoteOpen(n.copyId)) {
      tally.skippedBusy.push(n.copyId);
      continue;
    }
    const release = tryLockNote(n.copyId, "reconcile");
    if (!release) {
      tally.skippedBusy.push(n.copyId);
      continue;
    }
    try {
      await updateNote(n.copyId, {
        title: n.title,
        content: n.content,
        plaintext,
        tags: n.tags,
        frontmatter: n.frontmatter,
        parent_id: n.parentCopyId,
        sort_order: n.sortOrder,
      });
      tally.updated++;
      touched = true;
      await afterWrite(n.copyId, n.title, n.content);
    } finally {
      release();
    }
  }

  if (touched || plan.container.create) {
    try {
      const [notes, trashedNotes] = await Promise.all([getAllNotes(), getTrashedNotes()]);
      useNoteStore.setState({ notes, trashedNotes });
    } catch (err) {
      console.warn("[publish] store refresh failed:", err);
    }
    if (useAIStore.getState().enabled) nudgeIndexer();
  }
  return tally;
}

/**
 * Copies whose source left the tree (excluded, trashed, purged or moved out) go to the trash, so
 * readers lose them at once. The top of each orphan subtree is first moved under the container:
 * the server's share_note refuses a tree that contains a trashed note, and a trashed copy left
 * in the tree would block every later publish. Does nothing while any planned copy was not
 * written, because such a copy may still hang under an orphan and would be trashed with it.
 */
async function trashOrphans(plan: OkPlan, tally: WriteTally): Promise<OrphanResult> {
  const db = await getDb();
  const stored = await db.select<StoredLink[]>(
    `SELECT copy_note_id, source_note_id FROM publish_links WHERE root_copy_id = $1`,
    [plan.rootCopyId]
  );
  const orphanIds = findOrphanCopies(stored, plan.notes.map((n) => n.copyId));
  if (orphanIds.length === 0) return { trashed: [], busy: [] };
  if (tally.skippedBusy.length > 0 || tally.skippedTrash.length > 0) return { trashed: [], busy: orphanIds };

  const rows: { id: string; parent_id: string | null }[] = [];
  for (let i = 0; i < orphanIds.length; i += 200) {
    const part = orphanIds.slice(i, i + 200);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    rows.push(
      ...(await db.select<{ id: string; parent_id: string | null }[]>(
        `SELECT id, parent_id FROM notes WHERE id IN (${marks}) AND deleted_at IS NULL`,
        part
      ))
    );
  }
  if (rows.length === 0) return { trashed: [], busy: [] };
  if (rows.some((r) => isNoteOpen(r.id))) return { trashed: [], busy: orphanIds };

  const tops = orphanTops(rows);
  const releases: Array<() => void> = [];
  try {
    for (const id of tops) {
      const release = tryLockNote(id, "reconcile");
      if (!release) return { trashed: [], busy: orphanIds };
      releases.push(release);
    }
    for (const id of tops) {
      await updateNote(id, { parent_id: plan.container.id });
      await trashNote(id);
    }
  } finally {
    for (const release of releases) release();
  }

  try {
    const [notes, trashedNotes] = await Promise.all([getAllNotes(), getTrashedNotes()]);
    useNoteStore.setState({ notes, trashedNotes });
  } catch (err) {
    console.warn("[publish] store refresh failed:", err);
  }
  const topSet = new Set(tops);
  return { trashed: [...tops, ...rows.map((r) => r.id).filter((id) => !topSet.has(id))], busy: [] };
}

/** Publish all: rebuild the whole copy tree under the "Published" container from the source. */
export async function publishAll(rootId: string): Promise<PublishOutcome> {
  const session = useSyncStore.getState().session;
  if (!session) return { ok: false, reason: "not_signed_in" };
  const ownerId = session.user.id;

  const state = await loadPublishState();
  const { vault, revisions } = await loadVault(rootId);
  const plan = planPublish({
    rootId,
    vault,
    containerId: state.containerId,
    existingLinks: state.links,
    linkRoots: state.linkRoots,
    knownBlocks: state.blocks,
    newId: () => crypto.randomUUID(),
  });
  if (!plan.ok) return { ok: false, reason: plan.reason };

  // F125: remember what was recorded before, so a note that is skipped below keeps it.
  const db = await getDb();
  const before = await db.select<{ source_note_id: string; last_published_source_revision: number }[]>(
    `SELECT source_note_id, last_published_source_revision FROM publish_links WHERE root_copy_id = $1`,
    [plan.rootCopyId]
  );
  const recordedBefore = new Map(before.map((r) => [r.source_note_id, r.last_published_source_revision]));

  const tally = await writeCopies(plan);
  const orphans = await trashOrphans(plan, tally);
  const recordRevisions = revisionsForRecord(
    plan.notes,
    new Set([...tally.skippedBusy, ...tally.skippedTrash]),
    revisions,
    recordedBefore
  );

  // Record after the notes exist. If some copies were skipped as busy, the mirror still lists
  // them (they exist); their block map may lag until the next publish rewrites them.
  await recordPublish({
    plan,
    ownerId,
    sourceRootId: rootId,
    sourceRevisions: recordRevisions,
    now: Date.now(),
    keepLinks: new Set(orphans.busy),
  });
  await useCopyIdStore.getState().load(); // hide the new copies from suggestion lists at once (4.5c)

  return {
    ok: true,
    rootCopyId: plan.rootCopyId,
    tally,
    skipped: plan.skipped,
    incomplete: tally.skippedBusy.length + tally.skippedTrash.length + orphans.busy.length > 0,
    pushOrder: [plan.container.id, ...plan.notes.map((n) => n.copyId)],
    orphans,
  };
}
